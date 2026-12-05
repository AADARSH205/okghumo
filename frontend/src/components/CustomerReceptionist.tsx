import { useEffect, useState } from 'react';
import { Mic, Send, ShieldAlert, Clock, CheckCircle2, Sparkles } from 'lucide-react';
import { api } from '../api';

interface ChatMessage {
  id: string;
  role: 'customer' | 'assistant' | 'system';
  text: string;
  tools?: string[];
  isHold?: boolean;
}

const SYNTHETIC_CALLERS = [
  { label: 'Rohit Verma (6→9 Resize)', phone: '+919800000103', name: 'Rohit Verma', prompt: 'Please hold 6 seats for 10:30 AM rafting' },
  { label: 'Priya Nair (Returning)', phone: '+919800000102', name: 'Priya Nair', prompt: 'Hi, what is my booking status?' },
  { label: 'Kabir Das (38kg Bungee)', phone: '+919800000105', name: 'Kabir Das', prompt: 'Can I book 83m bungee? My weight is 38 kg.' },
  { label: 'Meera Joshi (Pregnancy)', phone: '+919800000104', name: 'Meera Joshi', prompt: 'Hi, I want rafting for 2 people, I am pregnant.' },
  { label: 'Sneha Patel (GoPro FAQ)', phone: '+919800000108', name: 'Sneha Patel', prompt: 'Do you provide GoPro rentals or waterproof phone pouches for rafting?' },
  { label: 'New Guest (Saturday)', phone: '+919800000999', name: 'Demo Guest', prompt: 'Hi, do you have rafting availability for 4 people on Saturday?' },
];

export default function CustomerReceptionist() {
  const [selectedCallerIdx, setSelectedCallerIdx] = useState(0);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [voiceMode, setVoiceMode] = useState('SIMULATED');
  const [consentLang, setConsentLang] = useState<'hinglish' | 'english'>('hinglish');
  const [consentGiven, setConsentGiven] = useState(false);
  const [consentPrompt, setConsentPrompt] = useState('');
  const [activeHold, setActiveHold] = useState<Record<string, unknown> | null>(null);
  const [whatsappView, setWhatsappView] = useState(false);
  const [isVoiceActive, setIsVoiceActive] = useState(false);

  useEffect(() => {
    api.voiceReadiness()
      .then((r) => {
        setVoiceMode(r.mode);
        setConsentPrompt(r.consent_prompts[consentLang] || '');
      })
      .catch(() => {});
  }, [consentLang]);

  const startSession = async (callerIdx: number, asVoice = false) => {
    setError(null);
    setLoading(true);
    setActiveHold(null);
    const caller = SYNTHETIC_CALLERS[callerIdx];
    try {
      if (asVoice) {
        const res = await api.startVoiceSession({
          phone: caller.phone,
          name: caller.name,
          consent_given: consentGiven,
          consent_lang: consentLang,
        });
        setSessionId(res.session_id);
        setSessionToken(res.session_token);
        setIsVoiceActive(true);
        setMessages([
          {
            id: 'sys_1',
            role: 'system',
            text: `Voice session (${res.voice_mode}) started for ${caller.name}. Consent recorded (${consentLang}).`,
          },
        ]);
      } else {
        const res = await api.createConversation({
          phone: caller.phone,
          name: caller.name,
          channel: 'chat',
        });
        setSessionId(res.session_id);
        setSessionToken(res.session_token);
        setMessages([
          {
            id: 'sys_1',
            role: 'system',
            text: `Private customer session started for ${caller.name} (${res.session_id}).`,
          },
        ]);
      }
      setInput(caller.prompt);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to start session');
    } finally {
      setLoading(false);
    }
  };

  const handleSend = async (customText?: string) => {
    const text = (customText ?? input).trim();
    if (!text || loading) return;

    let sid = sessionId;
    let tok = sessionToken;
    if (!sid || !tok) {
      const caller = SYNTHETIC_CALLERS[selectedCallerIdx];
      const created = await api.createConversation({ phone: caller.phone, name: caller.name, channel: 'chat' });
      sid = created.session_id;
      tok = created.session_token;
      setSessionId(sid);
      setSessionToken(tok);
    }

    setError(null);
    setLoading(true);
    setMessages((prev) => [...prev, { id: `c_${Date.now()}`, role: 'customer', text }]);
    if (!customText) setInput('');

    try {
      const res = await api.sendMessage(sid, tok, text);
      const holdInfo = (res.action_result as { hold?: Record<string, unknown> })?.hold;
      if (holdInfo && holdInfo.hold_created) {
        setActiveHold(holdInfo);
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: res.reply,
          tools: res.tools_used,
          isHold: Boolean(holdInfo?.hold_created),
        },
      ]);
    } catch (e) {
      setError(
        e instanceof Error
          ? `Let me double-check that with the base camp: ${e.message}`
          : 'Let me double-check that with the base camp. Please try again.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      {/* Left: Synthetic Caller Simulator & Voice Consent */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-5 shadow-xs">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-emerald-600" />
            Demo Caller Simulator
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Select a synthetic persona to test grounded AI reception, safety rules, and temporary holds.
          </p>
        </div>

        <div className="space-y-2">
          <label className="block text-xs font-medium text-slate-700">Synthetic Caller</label>
          <select
            aria-label="Synthetic Caller"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            value={selectedCallerIdx}
            onChange={(e) => setSelectedCallerIdx(Number(e.target.value))}
          >
            {SYNTHETIC_CALLERS.map((c, idx) => (
              <option key={c.phone} value={idx}>
                {c.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => startSession(selectedCallerIdx, false)}
            disabled={loading}
            className="w-full rounded-lg bg-slate-900 text-white py-2 px-3 text-sm font-medium hover:bg-slate-800 disabled:opacity-50"
          >
            Start Chat Session
          </button>
        </div>

        <div className="border-t border-slate-100 pt-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <Mic className="w-3.5 h-3.5 text-indigo-600" />
              Voice Channel
            </span>
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
              {voiceMode}
            </span>
          </div>

          <div className="flex gap-2 text-xs">
            <button
              type="button"
              onClick={() => setConsentLang('hinglish')}
              className={`px-2.5 py-1 rounded border ${consentLang === 'hinglish' ? 'bg-indigo-50 border-indigo-300 text-indigo-800 font-medium' : 'border-slate-200 text-slate-600'}`}
            >
              Hinglish
            </button>
            <button
              type="button"
              onClick={() => setConsentLang('english')}
              className={`px-2.5 py-1 rounded border ${consentLang === 'english' ? 'bg-indigo-50 border-indigo-300 text-indigo-800 font-medium' : 'border-slate-200 text-slate-600'}`}
            >
              English
            </button>
          </div>

          <p className="text-xs text-slate-600 bg-slate-50 p-2.5 rounded-lg border border-slate-200">
            "{consentPrompt}"
          </p>

          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={consentGiven}
              onChange={(e) => setConsentGiven(e.target.checked)}
              className="rounded border-slate-300"
            />
            Customer grants recording consent
          </label>

          <button
            type="button"
            onClick={() => startSession(selectedCallerIdx, true)}
            disabled={loading}
            className="w-full rounded-lg border border-indigo-600 text-indigo-700 py-2 px-3 text-sm font-medium hover:bg-indigo-50 disabled:opacity-50"
          >
            Start Voice Session (Consent Gated)
          </button>
        </div>

        <div className="border-t border-slate-100 pt-4 space-y-2">
          <div className="text-xs font-medium text-slate-600">Quick Scripted Prompts</div>
          <div className="flex flex-wrap gap-1.5">
            {[
              'Check rafting availability for 6 people',
              'Hold 6 seats at 10:30 AM',
              'Resize my hold to 9 people',
              'Hold 3 seats at 1:00 PM',
            ].map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => handleSend(q)}
                className="text-xs px-2.5 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 text-left"
              >
                {q}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Right: Customer Chat Interface */}
      <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200 flex flex-col h-[640px] shadow-xs">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">OkGhumo AI Receptionist</h2>
            <p className="text-xs text-slate-500">
              {sessionId ? `Active Session: ${sessionId}` : 'Select a caller or type a message to begin'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {isVoiceActive && (
              <div className="flex items-center gap-0.5 px-2.5 py-1 rounded-full bg-indigo-50 border border-indigo-200" title="Voice active">
                {[12, 20, 14, 22, 10, 18].map((h, i) => (
                  <span
                    key={i}
                    className="w-0.5 bg-indigo-600 rounded-full animate-pulse"
                    style={{ height: `${h}px`, animationDelay: `${i * 120}ms` }}
                  />
                ))}
                <span className="text-[10px] font-medium text-indigo-700 ml-1.5">Voice Live</span>
              </div>
            )}
            <button
              type="button"
              onClick={() => setWhatsappView((v) => !v)}
              className={`text-xs px-2.5 py-1 rounded-md border font-medium transition ${
                whatsappView
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {whatsappView ? 'WhatsApp View' : 'Web Chat'}
            </button>
          </div>
          {activeHold && (
            <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-medium">
              <Clock className="w-3.5 h-3.5" />
              Temporary Hold: {String(activeHold.hold_id)} ({String(activeHold.seats)} seats — Not Confirmed)
            </div>
          )}
        </div>

        <div className={`flex-1 overflow-y-auto p-5 space-y-3 ${whatsappView ? 'bg-[#efeae2]' : 'bg-slate-50/50'}`}>
          {messages.length === 0 && (
            <div className="text-center text-sm text-slate-400 mt-16">
              Start a session from the simulator or send a message below.
            </div>
          )}
          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex ${m.role === 'customer' ? 'justify-end' : m.role === 'system' ? 'justify-center' : 'justify-start'}`}
            >
              {m.role === 'system' ? (
                <span className="text-[11px] text-slate-500 bg-slate-200/70 px-3 py-1 rounded-full">
                  {m.text}
                </span>
              ) : (
                <div
                  className={`max-w-[82%] rounded-xl px-4 py-2.5 text-sm ${
                    m.role === 'customer'
                      ? 'bg-slate-900 text-white'
                      : 'bg-white border border-slate-200 text-slate-800 shadow-2xs'
                  }`}
                >
                  <p className="whitespace-pre-wrap leading-relaxed">{m.text}</p>
                  {m.tools && m.tools.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {m.tools.map((t) => (
                        <span
                          key={t}
                          className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200"
                        >
                          <CheckCircle2 className="w-2.5 h-2.5" />
                          {t}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
          {loading && <div className="text-xs text-slate-500 italic">Checking authoritative backend state...</div>}
        </div>

        {error && (
          <div className="mx-5 mb-2 px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            {error}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="p-4 border-t border-slate-200 flex gap-2 bg-white rounded-b-xl"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about availability, temporary holds, safety rules..."
            className="flex-1 rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 text-white px-4 py-2 text-sm font-medium hover:bg-emerald-700 disabled:opacity-50"
          >
            <Send className="w-4 h-4" />
            Send
          </button>
        </form>
      </div>
    </div>
  );
}
