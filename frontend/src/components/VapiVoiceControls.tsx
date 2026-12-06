import { useCallback, useEffect, useRef, useState } from 'react';
import type Vapi from '@vapi-ai/web';
import { Mic, MicOff, Square, Volume2 } from 'lucide-react';
import { api, ApiError, type VoiceLang, type VoiceReadiness } from '../api';
import { enumerateAudioInputs, subscribeDeviceChange, type AudioInputDevice } from '../utils/voiceAudio';

const LANGUAGES = [
  { id: 'auto', label: 'Auto' },
  { id: 'hinglish', label: 'Hinglish' },
  { id: 'english', label: 'English' },
  { id: 'hindi', label: 'Hindi' },
] as const;

const STATUS = {
  idle: 'Ready to call',
  connecting: 'Connecting…',
  listening: 'Listening',
  processing: 'Processing…',
  speaking: 'Speaking',
  reconnecting: 'Reconnecting…',
  ended: 'Call ended',
} as const;

type CallState = keyof typeof STATUS;
type Attempt = {
  abort: AbortController;
  sdk?: Vapi;
  track?: MediaStreamTrack;
  timer?: number;
};
type Session = { id: string; token: string };

function callError(error: unknown): string {
  if (error instanceof ApiError && [403, 429, 503].includes(error.status ?? 0)) return error.message;
  if (error && typeof error === 'object' && 'name' in error) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
      return 'Microphone access was blocked. Allow access in your browser settings to retry.';
    }
    if (error.name === 'NotFoundError' || error.name === 'OverconstrainedError') {
      return 'No microphone was found. Connect a microphone or choose a different device.';
    }
    if (error.name === 'NotReadableError') {
      return 'The microphone is unavailable. Check that it is connected and free, then retry.';
    }
  }
  return 'Could not connect the voice call. Check your connection and try again, or use web chat.';
}

export default function VapiVoiceControls({ caller }: { caller: { name: string; phone: string } }) {
  const [readiness, setReadiness] = useState<VoiceReadiness>();
  const [lang, setLang] = useState<VoiceLang>('hinglish');
  const [consent, setConsent] = useState(false);
  const [devices, setDevices] = useState<AudioInputDevice[]>([]);
  const [deviceId, setDeviceId] = useState('');
  const [state, setState] = useState<CallState>('idle');
  const [muted, setMuted] = useState(false);
  const [level, setLevel] = useState(0);
  const [captions, setCaptions] = useState<Array<{ role: string; text: string }>>([]);
  const [session, setSession] = useState<Session>();
  const [callId, setCallId] = useState('');
  const [transcript, setTranscript] = useState('');
  const [transcriptStatus, setTranscriptStatus] = useState('');
  const [error, setError] = useState('');
  const active = useRef<Attempt | null>(null);
  const transcriptRequest = useRef<AbortController | null>(null);
  const configured = readiness?.vapi_configured === true;
  const busy = state !== 'idle' && state !== 'ended';
  const connected = busy && state !== 'connecting';

  const release = useCallback(() => {
    const attempt = active.current;
    active.current = null;
    if (!attempt) return;
    attempt.abort.abort();
    window.clearTimeout(attempt.timer);
    attempt.track?.stop();
    // Defer until after SDK event handlers have finished dispatching.
    if (attempt.sdk) void Promise.resolve().then(() => attempt.sdk?.stop()).catch(() => {});
  }, []);

  const finish = useCallback((message = '') => {
    release();
    setState('ended');
    setMuted(false);
    setLevel(0);
    setError(message);
  }, [release]);

  useEffect(() => {
    let mounted = true;
    const refreshDevices = () => {
      void enumerateAudioInputs().then((list) => {
        if (!mounted) return;
        setDevices(list);
        setDeviceId((id) => list.some((device) => device.deviceId === id) ? id : '');
      });
    };
    refreshDevices();
    void api.voiceReadiness().then((result) => {
      if (mounted) setReadiness(result);
    }).catch(() => {});
    const unsubscribe = subscribeDeviceChange(refreshDevices);
    const onPageHide = () => {
      if (active.current) finish();
    };
    window.addEventListener('pagehide', onPageHide);
    return () => {
      mounted = false;
      unsubscribe();
      window.removeEventListener('pagehide', onPageHide);
      transcriptRequest.current?.abort();
      release();
    };
  }, [finish, release]);

  const start = async () => {
    if (!consent || active.current) return;
    setError('');
    if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === 'undefined') {
      setError('Voice calling needs a browser with WebRTC and microphone access over HTTPS. You can use web chat.');
      return;
    }

    const attempt: Attempt = { abort: new AbortController() };
    active.current = attempt;
    transcriptRequest.current?.abort();
    const current = () => active.current === attempt;
    setState('connecting');
    setSession(undefined);
    setCallId('');
    setCaptions([]);
    setTranscript('');
    setTranscriptStatus('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: deviceId ? { deviceId: { exact: deviceId }, echoCancellation: true } : { echoCancellation: true },
      });
      const track = stream.getAudioTracks()[0];
      stream.getTracks().filter((item) => !current() || item !== track).forEach((item) => item.stop());
      if (!current()) return;
      if (!track || track.readyState === 'ended') throw new DOMException('No microphone', 'NotFoundError');
      attempt.track = track;
      void enumerateAudioInputs().then((list) => {
        if (current()) setDevices(list);
      });
      track.addEventListener('ended', () => {
        if (current()) finish('The microphone disconnected. Reconnect it and start a new call.');
      }, { once: true });
      attempt.timer = window.setTimeout(() => {
        if (current()) finish('The voice call timed out. Check your connection and try again.');
      }, 25000);
      const [launch, { default: vapiModule }] = await Promise.all([
        api.startVoiceSession({ phone: caller.phone, name: caller.name, consent_given: consent, consent_lang: lang }, attempt.abort.signal),
        import('@vapi-ai/web'),
      ]);
      if (!current()) return;
      setSession({ id: launch.session_id, token: launch.session_token });
      // Vite can wrap the SDK's CommonJS default export during development.
      const VapiSdk = typeof vapiModule === 'function'
        ? vapiModule
        : (vapiModule as { default: typeof vapiModule }).default;
      const sdk = new VapiSdk(launch.public_token, undefined, undefined, { audioSource: track });
      attempt.sdk = sdk;
      let callConnected = false;
      let reconnecting = false;
      const setSpeakingState = (next: CallState) => {
        if (current() && callConnected && !reconnecting) setState(next);
      };
      const markConnected = () => {
        if (!current() || callConnected) return;
        callConnected = true;
        window.clearTimeout(attempt.timer);
        setState('listening');
      };
      sdk.on('call-start', markConnected);
      sdk.on('call-end', () => {
        if (current()) finish(callConnected ? '' : callError(null));
      });
      sdk.on('error', (event) => {
        if (!current()) return;
        if (event?.type === 'daily-error') finish(callError(event.error));
        if (event?.type === 'audio-start-failed') {
          finish('The browser could not play the assistant’s audio. Check site audio permissions or use web chat.');
        }
      });
      sdk.on('volume-level', (volume) => {
        if (current()) setLevel(volume);
      });
      sdk.on('speech-start', () => setSpeakingState('speaking'));
      sdk.on('speech-end', () => setSpeakingState('listening'));
      sdk.on('network-connection', ({ event }) => {
        if (!current() || !callConnected) return;
        if (!reconnecting && ['disconnected', 'interrupted', 'reconnecting'].includes(event)) {
          reconnecting = true;
          setState('reconnecting');
          attempt.timer = window.setTimeout(() => {
            if (current()) finish('The call lost its connection. Start a new call to try again.');
          }, 25000);
        }
        if (reconnecting && ['connected', 'reconnected'].includes(event)) {
          reconnecting = false;
          window.clearTimeout(attempt.timer);
          setState('listening');
        }
      });
      sdk.on('message', (message) => {
        if (!current() || !message) return;
        if (message.type === 'user-interrupted') setSpeakingState('listening');
        if (message.type === 'status-update') {
          if (message.status === 'in-progress') markConnected();
          if (message.status === 'ended' && typeof message.endedReason === 'string' &&
              message.endedReason.includes('error')) finish(callError(null));
        }
        if (message.type === 'transcript' && message.transcriptType === 'final' &&
            ['assistant', 'user'].includes(message.role) && typeof message.transcript === 'string') {
          setCaptions((previous) => [...previous, { role: message.role, text: message.transcript }]);
          if (message.role === 'user') setSpeakingState('processing');
        }
      });

      const started = await sdk.start(launch.assistant_id, { variableValues: launch.variables });
      if (!current()) {
        await sdk.stop();
        return;
      }
      if (started?.id) setCallId(started.id);
      if (!started) finish(callError(null));
    } catch (err) {
      if (current()) finish(callError(err));
    }
  };

  const toggleMute = () => {
    const sdk = active.current?.sdk;
    if (!sdk) return;
    sdk.setMuted(!muted);
    setMuted(!muted);
  };

  const loadTranscript = async () => {
    if (!session) return;
    transcriptRequest.current?.abort();
    const request = new AbortController();
    transcriptRequest.current = request;
    setTranscriptStatus('Loading transcript…');
    try {
      const call = await api.voiceCall(session.id, session.token, request.signal);
      if (request.signal.aborted) return;
      if (call.vapi_call_id) setCallId(call.vapi_call_id);
      setTranscript(call.transcript || '');
      const terminal = ['FAILED', 'ENDED', 'EXPIRED'].includes(call.status);
      setTranscriptStatus(call.transcript ? '' : terminal ? 'No saved transcript yet. You can try again shortly.' : 'Vapi is still finalizing this call. Try again shortly.');
    } catch {
      if (!request.signal.aborted) setTranscriptStatus('Could not load the transcript. Try again shortly.');
    }
  };

  return (
    <section className="rounded-xl border border-[var(--line)] p-3.5 space-y-2.5" style={{ background: 'var(--paper)' }} aria-label="Voice assistant">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-[0.1em] muted flex items-center gap-1.5">
          <Mic className="w-3.5 h-3.5 text-[var(--sun)]" aria-hidden="true" />
          Voice Assistant
        </h3>
        {readiness?.mode === 'LIVE' && <span className="pill ok">Vapi</span>}
      </div>

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Voice language selection">
        {LANGUAGES.map((option) => (
          <button key={option.id} type="button" disabled={busy} aria-pressed={lang === option.id}
            onClick={() => setLang(option.id)} className={`chip${lang === option.id ? ' on' : ''}`}>
            {option.label}
          </button>
        ))}
      </div>
      <p className="text-xs text-[var(--ink-2)]">Vapi processes your voice and OkGhumo saves the call transcript.</p>
      <label className="check cursor-pointer">
        <input type="checkbox" checked={consent} onChange={(event) => {
          setConsent(event.target.checked);
          if (!event.target.checked && active.current) finish();
        }} />
        <span>I consent to voice processing and transcript storage</span>
      </label>
      {devices.length > 0 && (
        <label className="field text-xs">
          <span>Microphone device</span>
          <select value={deviceId} disabled={busy} onChange={(event) => setDeviceId(event.target.value)}>
            <option value="">System default</option>
            {devices.filter((device) => !device.deviceId.startsWith('default-')).map((device) => <option key={device.deviceId} value={device.deviceId}>{device.label}</option>)}
          </select>
        </label>
      )}

      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn sun sm" onClick={() => busy ? finish() : void start()}
          disabled={!busy && (!consent || !configured)}>
          {busy ? <Square className="w-4 h-4" aria-hidden="true" /> : <Mic className="w-4 h-4" aria-hidden="true" />}
          {state === 'connecting' ? 'Cancel call' : busy ? 'End voice call' : 'Start voice call'}
        </button>
        {connected && (
          <button type="button" className="btn ghost sm" onClick={toggleMute}>
            {muted ? <MicOff className="w-4 h-4" aria-hidden="true" /> : <Mic className="w-4 h-4" aria-hidden="true" />}
            {muted ? 'Unmute mic' : 'Mute mic'}
          </button>
        )}
      </div>
      <div className="flex items-center gap-2 text-xs" role="status">
        {state === 'speaking' && <Volume2 aria-hidden="true" className="w-4 h-4" style={{ opacity: 0.45 + 0.55 * level }} />}
        <span>{readiness && !configured ? 'Voice calling is unavailable. You can use web chat.' : STATUS[state]}</span>
        {connected && <span className="muted">{muted ? '· Mic muted' : '· Mic on'}</span>}
      </div>
      {error && <p className="note err text-xs" role="alert">{error}</p>}
      {captions.length > 0 && (
        <div role="log" aria-label="Live voice transcript" className="max-h-32 space-y-1 overflow-auto text-xs">
          {captions.map((caption, index) => (
            <p key={index}><strong>{caption.role === 'user' ? 'You' : 'Oki'}</strong> {caption.text}</p>
          ))}
        </div>
      )}
      {state === 'ended' && session && (
        <button type="button" className="chip text-xs" onClick={() => void loadTranscript()}>Load saved transcript</button>
      )}
      {state === 'ended' && callId && <p className="text-xs muted break-all">Vapi call ID {callId}</p>}
      {transcriptStatus && <p className="text-xs muted" role="status">{transcriptStatus}</p>}
      {transcript && <p className="max-h-32 overflow-auto whitespace-pre-wrap text-xs" aria-label="Saved voice transcript">{transcript}</p>}
    </section>
  );
}
