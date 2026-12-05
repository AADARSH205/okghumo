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
        setIsVoiceActive(false);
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
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-[24px]">
      {/* Left: Synthetic Caller Simulator & Voice Consent */}
      <div className="bg-[#FFFFFF] rounded-[14px] border border-[#E6E7EC] p-[24px] space-y-[26px] shadow-[0_2px_12px_rgba(11,11,18,0.04)]">
        <div>
          <h2 className="text-[12px] leading-[16px] font-semibold uppercase tracking-[0.08em] text-[#6B6F7C] flex items-center gap-[6px]">
            <Sparkles className="w-4 h-4 text-[#FF7A26]" />
            Demo Caller Simulator
          </h2>
          <p className="text-[14px] leading-[20px] font-medium text-[#6B6F7C] mt-[6px]">
            Select a synthetic persona to test grounded AI reception, safety rules, and temporary holds.
          </p>
        </div>

        <div className="space-y-[14px]">
          <label className="block text-[12px] leading-[16px] font-semibold text-[#0B0B12]">Synthetic Caller</label>
          <select
            aria-label="Synthetic Caller"
            className="w-full rounded-[14px] border border-[#E6E7EC] px-[16px] py-[12px] text-[14px] font-medium bg-[#FFFFFF] text-[#0B0B12] focus:outline-none focus:ring-2 focus:ring-[#5C8CFF]"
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
            className="w-full h-[48px] rounded-full bg-[#0B0B12] text-[#FFFFFF] px-[22px] text-[15px] leading-[20px] font-semibold hover:opacity-90 disabled:opacity-50 transition"
          >
            Start Chat Session
          </button>
        </div>

        <div className="border-t border-[#E6E7EC] pt-[14px] space-y-[14px]">
          <div className="flex items-center justify-between">
            <span className="text-[12px] leading-[16px] font-semibold uppercase tracking-[0.08em] text-[#6B6F7C] flex items-center gap-[6px]">
              <Mic className="w-3.5 h-3.5 text-[#FF7A26]" />
              Voice Channel
            </span>
            <span className="text-[12px] leading-[16px] font-semibold px-[14px] py-[4px] rounded-full bg-[#F5F5F7] text-[#FF7A26] border border-[#E6E7EC]">
              {voiceMode}
            </span>
          </div>

          <div className="flex gap-[6px]">
            <button
              type="button"
              onClick={() => setConsentLang('hinglish')}
              className={`px-[14px] py-[8px] rounded-full text-[14px] leading-[20px] font-medium border transition ${
                consentLang === 'hinglish'
                  ? 'bg-[#0B0B12] text-[#FFFFFF] border-[#0B0B12]'
                  : 'bg-[#FFFFFF] text-[#0B0B12] border-[#E6E7EC] hover:bg-[#F5F5F7]'
              }`}
            >
              Hinglish
            </button>
            <button
              type="button"
              onClick={() => setConsentLang('english')}
              className={`px-[14px] py-[8px] rounded-full text-[14px] leading-[20px] font-medium border transition ${
                consentLang === 'english'
                  ? 'bg-[#0B0B12] text-[#FFFFFF] border-[#0B0B12]'
                  : 'bg-[#FFFFFF] text-[#0B0B12] border-[#E6E7EC] hover:bg-[#F5F5F7]'
              }`}
            >
              English
            </button>
          </div>

          <p className="text-[14px] leading-[20px] text-[#6B6F7C] bg-[#F5F5F7] p-[14px] rounded-[9px] border border-[#E6E7EC]">
            "{consentPrompt}"
          </p>

          <label className="flex items-center gap-[8px] text-[14px] text-[#0B0B12] cursor-pointer">
            <input
              type="checkbox"
              checked={consentGiven}
              onChange={(e) => setConsentGiven(e.target.checked)}
              className="rounded border-[#E6E7EC] accent-[#0B0B12]"
            />
            Customer grants recording consent
          </label>

          <button
            type="button"
            onClick={() => startSession(selectedCallerIdx, true)}
            disabled={loading}
            className="w-full h-[40px] rounded-full border border-[#E6E7EC] bg-[#FFFFFF] text-[#0B0B12] px-[18px] text-[15px] leading-[20px] font-semibold hover:bg-[#F5F5F7] disabled:opacity-50 transition"
          >
            Start Voice Session
          </button>
        </div>

        <div className="border-t border-[#E6E7EC] pt-[14px] space-y-[8px]">
          <div className="text-[12px] leading-[16px] font-semibold text-[#6B6F7C]">Quick Scripted Prompts</div>
          <div className="flex flex-wrap gap-[6px]">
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
                className="text-[12px] leading-[16px] font-medium px-[14px] py-[8px] rounded-full bg-[#FFFFFF] hover:bg-[#0B0B12] hover:text-[#FFFFFF] text-[#0B0B12] border border-[#E6E7EC] text-left transition"
              >
                {q}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Right: Customer Chat Interface */}
      <div className="lg:col-span-2 bg-[#FFFFFF] rounded-[14px] border border-[#E6E7EC] flex flex-col h-[660px] shadow-[0_2px_12px_rgba(11,11,18,0.04)]">
        <div className="px-[24px] py-[14px] border-b border-[#E6E7EC] flex flex-wrap items-center justify-between gap-[14px]">
          <div>
            <h2 className="text-[23px] leading-[28px] font-semibold text-[#0B0B12]">OkGhumo AI Receptionist</h2>
            <p className="text-[12px] leading-[16px] text-[#6B6F7C] mt-[2px]">
              {sessionId ? `Active Session: ${sessionId}` : 'Select a caller or type a message to begin'}
            </p>
          </div>
          <div className="flex items-center gap-[8px]">
            {isVoiceActive && (
              <div className="flex items-center gap-0.5 px-[14px] py-[6px] rounded-full bg-[#F5F5F7] border border-[#E6E7EC]" title="Voice active">
                {[12, 20, 14, 22, 10, 18].map((h, i) => (
                  <span
                    key={i}
                    className="w-0.5 bg-[#FF7A26] rounded-full animate-pulse"
                    style={{ height: `${h}px`, animationDelay: `${i * 120}ms` }}
                  />
                ))}
                <span className="text-[12px] font-semibold text-[#0B0B12] ml-[6px]">Voice Live</span>
              </div>
            )}
            <button
              type="button"
              onClick={() => setWhatsappView((v) => !v)}
              className={`px-[14px] py-[8px] rounded-full text-[14px] leading-[20px] font-medium border transition ${
                whatsappView
                  ? 'bg-[#0B0B12] text-[#FFFFFF] border-[#0B0B12]'
                  : 'bg-[#FFFFFF] text-[#0B0B12] border-[#E6E7EC] hover:bg-[#F5F5F7]'
              }`}
            >
              {whatsappView ? 'WhatsApp View' : 'Web Chat'}
            </button>
          </div>
          {activeHold && (
            <div className="flex items-center gap-[6px] px-[14px] py-[6px] rounded-full bg-[#F5F5F7] border border-[#FF7A26] text-[#0B0B12] text-[12px] font-semibold">
              <Clock className="w-3.5 h-3.5 text-[#FF7A26]" />
              Temporary Hold: {String(activeHold.hold_id)} ({String(activeHold.seats)} seats — Not Confirmed)
            </div>
          )}
        </div>

        <div className={`flex-1 overflow-y-auto p-[24px] space-y-[14px] ${whatsappView ? 'bg-[#F5F5F7]' : 'bg-[#FFFFFF]'}`}>
          {messages.length === 0 && (
            <div className="text-center text-[14px] text-[#A7AAB8] mt-16">
              Start a session from the simulator or send a message below.
            </div>
          )}
          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex ${m.role === 'customer' ? 'justify-end' : m.role === 'system' ? 'justify-center' : 'justify-start'}`}
            >
              {m.role === 'system' ? (
                <span className="text-[12px] leading-[16px] font-medium text-[#6B6F7C] bg-[#F5F5F7] border border-[#E6E7EC] px-[14px] py-[6px] rounded-full">
                  {m.text}
                </span>
              ) : (
                <div
                  className={`max-w-[82%] rounded-[14px] px-[16px] py-[12px] text-[14px] leading-[20px] ${
                    m.role === 'customer'
                      ? 'bg-[#0B0B12] text-[#FFFFFF]'
                      : 'bg-[#F5F5F7] border border-[#E6E7EC] text-[#0B0B12]'
                  }`}
                >
                  <p className="whitespace-pre-wrap">{m.text}</p>
                  {m.tools && m.tools.length > 0 && (
                    <div className="mt-[8px] flex flex-wrap gap-[6px]">
                      {m.tools.map((t) => (
                        <span
                          key={t}
                          className="inline-flex items-center gap-[4px] text-[12px] font-semibold px-[10px] py-[2px] rounded-full bg-[#FFFFFF] text-[#0B0B12] border border-[#E6E7EC]"
                        >
                          <CheckCircle2 className="w-3 h-3 text-[#FF7A26]" />
                          {t}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
          {loading && <div className="text-[12px] text-[#6B6F7C] italic">Checking authoritative backend state...</div>}
        </div>

        {error && (
          <div className="mx-[24px] mb-[8px] px-[14px] py-[10px] rounded-[9px] bg-[#FFFFFF] border border-[#E5484D] text-[#E5484D] text-[12px] font-medium flex items-center gap-[8px]">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            {error}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="p-[14px] border-t border-[#E6E7EC] flex gap-[14px] bg-[#FFFFFF] rounded-b-[14px]"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about availability, temporary holds, safety rules..."
            className="flex-1 rounded-[14px] border border-[#E6E7EC] bg-[#FFFFFF] text-[#0B0B12] placeholder-[#A7AAB8] px-[16px] py-[12px] text-[16px] leading-[24px] focus:outline-none focus:ring-2 focus:ring-[#5C8CFF]"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="inline-flex items-center gap-[6px] h-[48px] rounded-full bg-[#0B0B12] text-[#FFFFFF] px-[22px] text-[15px] leading-[20px] font-semibold hover:opacity-90 disabled:opacity-50 transition"
          >
            <Send className="w-4 h-4 text-[#FF7A26]" />
            Send
          </button>
        </form>
      </div>
    </div>
  );
}
