import { useState } from 'react';
import { Bot, MessageSquare, PauseCircle, PhoneOff, PlayCircle, Send, Sparkles, UserCheck } from 'lucide-react';
import { api, type AdminSupportChatListItem, type SupportChatState } from '../../api';
import type { Lang } from '../../i18n/commandCenterI18n';
import StatusBadge from './StatusBadge';

interface CustomersViewProps {
  token: string;
  lang: Lang;
  chats: AdminSupportChatListItem[];
  activeChat: SupportChatState | null;
  onSelectChat: (chatId: string) => void;
  onRefresh: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

type InboxFilter = 'new_messages' | 'waiting_for_reply' | 'completed';

export default function CustomersView({
  token,
  lang,
  chats,
  activeChat,
  onSelectChat,
  onRefresh,
  onNotify,
}: CustomersViewProps) {
  const [viewFilter, setViewFilter] = useState<InboxFilter>('new_messages');
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);

  const filteredChats = chats.filter((c) => {
    if (viewFilter === 'completed') return c.archived;
    if (viewFilter === 'new_messages') return !c.archived && (c.unread || c.last_message_sender === 'user');
    return !c.archived && !c.unread && c.last_message_sender !== 'user';
  });

  const handleToggleAutoReply = async (chatId: string, enableAi: boolean) => {
    try {
      await api.adminToggleAutopilot(token, chatId, enableAi);
      onNotify(enableAi ? 'AI is now replying automatically.' : 'Automatic replies paused. Operator is replying.');
      onSelectChat(chatId);
      onRefresh();
    } catch (e) {
      onNotify(e instanceof Error ? e.message : 'Could not update reply mode', true);
    }
  };

  const handleSuggestReply = async (chatId: string) => {
    try {
      const res = await api.suggestAdminReply(token, chatId);
      setReplyText(res.suggested_reply);
    } catch (e) {
      onNotify(e instanceof Error ? e.message : 'Could not generate suggestion', true);
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeChat || !replyText.trim()) return;
    setSending(true);
    try {
      await api.adminSendReply(token, activeChat.id, replyText.trim(), false);
      setReplyText('');
      onSelectChat(activeChat.id);
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not send reply', true);
    } finally {
      setSending(false);
    }
  };

  const handleArchiveToggle = async (chat: SupportChatState) => {
    try {
      if (chat.archived) await api.adminUnarchiveChat(token, chat.id);
      else await api.adminArchiveChat(token, chat.id);
      onSelectChat(chat.id);
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update conversation status', true);
    }
  };

  return (
    <div className="space-y-6" data-testid="cc-customers-view">
      <div className="bg-white rounded-2xl border border-[#e2e6ea] p-5 space-y-4">
        <div>
          <h1 className="text-[24px] font-bold text-[#1a1d21]">
            {lang === 'hi' ? 'ग्राहक और संदेश' : 'Customers & Messages'}
          </h1>
          <p className="text-[16px] text-[#5c6470]">
            {lang === 'hi'
              ? 'ग्राहकों के संदेश एक जगह देखें और तय करें कि AI जवाब दे या आप खुद।'
              : 'Manage customer conversations in one place and choose whether AI or an operator replies.'}
          </p>
        </div>

        {/* 3 Straightforward Views (PRD § 5C) */}
        <div className="flex flex-wrap gap-2">
          {(
            [
              { id: 'new_messages', label: lang === 'hi' ? 'नए संदेश' : 'New Messages' },
              { id: 'waiting_for_reply', label: lang === 'hi' ? 'जवाब की प्रतीक्षा' : 'Waiting for Reply' },
              { id: 'completed', label: lang === 'hi' ? 'पूर्ण बातचीत' : 'Completed Conversations' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setViewFilter(tab.id)}
              className={`px-4 py-2.5 rounded-xl text-[16px] font-semibold cursor-pointer ${
                viewFilter === tab.id
                  ? 'bg-[#14643a] text-white'
                  : 'bg-[#f1f3f5] text-[#1a1d21] hover:bg-[#e5e9ed]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Conversation List */}
        <div className="bg-white rounded-2xl border border-[#e2e6ea] p-4 space-y-3">
          {filteredChats.length === 0 ? (
            <div className="p-4 text-[16px] text-[#5c6470]">
              {lang === 'hi' ? 'इस सूची में कोई बातचीत नहीं है।' : 'No conversations in this view.'}
            </div>
          ) : (
            filteredChats.map((c) => {
              const selected = activeChat?.id === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onSelectChat(c.id)}
                  className={`w-full text-left p-4 rounded-xl border transition-colors cursor-pointer space-y-2 ${
                    selected
                      ? 'border-[#14643a] bg-[#e8f6ee]'
                      : 'border-[#e2e6ea] bg-white hover:bg-[#f8f9fa]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[17px] font-bold text-[#1a1d21]">{c.customer_name}</div>
                      <div className="text-[14px] text-[#5c6470]">{c.customer_phone}</div>
                    </div>
                    <StatusBadge
                      tone={c.ai_autopilot ? 'green' : 'yellow'}
                      label={c.ai_autopilot ? 'AI is replying' : 'Operator is replying'}
                    />
                  </div>
                  <div className="text-[15px] text-[#495057] line-clamp-2">
                    {c.last_message_preview || 'No messages yet'}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Active Conversation Thread */}
        <div className="lg:col-span-2 bg-white rounded-2xl border border-[#e2e6ea] p-5 flex flex-col min-h-[520px]">
          {!activeChat ? (
            <div className="m-auto text-center space-y-2 text-[#5c6470]">
              <MessageSquare className="w-10 h-10 mx-auto opacity-50" aria-hidden="true" />
              <div className="text-[17px] font-semibold">
                {lang === 'hi' ? 'बातचीत देखने के लिए बाईं ओर से ग्राहक चुनें।' : 'Select a customer on the left to view messages.'}
              </div>
            </div>
          ) : (
            <>
              <div className="border-b border-[#e2e6ea] pb-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-[21px] font-bold text-[#1a1d21]">{activeChat.customer_name}</h2>
                  <div className="text-[15px] text-[#5c6470]">{activeChat.customer_phone}</div>
                </div>

                {/* Plain-language AI / Operator controls (PRD § 5C) */}
                <div className="flex flex-wrap items-center gap-2">
                  {activeChat.ai_autopilot ? (
                    <button
                      type="button"
                      onClick={() => handleToggleAutoReply(activeChat.id, false)}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#fef6dc] border border-[#f4d786] text-[#8a5700] text-[15px] font-semibold cursor-pointer"
                    >
                      <PauseCircle className="w-4 h-4" aria-hidden="true" />
                      <span>{lang === 'hi' ? 'ऑटो जवाब रोकें' : 'Pause automatic replies'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleToggleAutoReply(activeChat.id, true)}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#e8f6ee] border border-[#b7e2c8] text-[#14643a] text-[15px] font-semibold cursor-pointer"
                    >
                      <PlayCircle className="w-4 h-4" aria-hidden="true" />
                      <span>{lang === 'hi' ? 'AI को फिर से जवाब देने दें' : 'Let AI handle replies again'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => handleArchiveToggle(activeChat)}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-[#d0d7de] text-[15px] font-semibold cursor-pointer"
                  >
                    <UserCheck className="w-4 h-4" aria-hidden="true" />
                    <span>{activeChat.archived ? 'Reopen' : 'Mark Completed'}</span>
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto py-4 space-y-3 max-h-[340px]">
                {activeChat.messages.map((m) => (
                  <div
                    key={m.id}
                    className={`p-3.5 rounded-2xl max-w-[85%] text-[16px] ${
                      m.sender_type === 'user'
                        ? 'bg-[#f1f3f5] text-[#1a1d21]'
                        : 'bg-[#e8f6ee] text-[#14643a] ml-auto'
                    }`}
                  >
                    <div className="text-[13px] font-bold mb-1 flex items-center gap-1.5 opacity-80">
                      {m.sender_type === 'assistant' && <Bot className="w-3.5 h-3.5" aria-hidden="true" />}
                      <span>
                        {m.sender_type === 'user'
                          ? activeChat.customer_name
                          : m.sender_type === 'assistant'
                          ? 'AI Assistant'
                          : 'Operator'}
                      </span>
                    </div>
                    <div>{m.content}</div>
                  </div>
                ))}
              </div>

              {/* Suggested Reply + Send Form */}
              <form onSubmit={handleSendReply} className="border-t border-[#e2e6ea] pt-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => handleSuggestReply(activeChat.id)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#d0d7de] bg-[#f8f9fa] hover:bg-[#f1f3f5] text-[15px] font-semibold cursor-pointer"
                  >
                    <Sparkles className="w-4 h-4 text-[#14643a]" aria-hidden="true" />
                    <span>{lang === 'hi' ? 'सुझाया गया जवाब भरें' : 'Insert Suggested Reply'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      api
                        .updateCustomerPreferences(token, activeChat.lead_id, { do_not_call: true })
                        .then(() => onNotify('Do-Not-Call preference saved.'))
                        .catch(() => {})
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[14px] text-[#5c6470] hover:text-[#a61d14] cursor-pointer"
                  >
                    <PhoneOff className="w-4 h-4" aria-hidden="true" />
                    <span>Mark Do-Not-Call</span>
                  </button>
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder={lang === 'hi' ? 'ग्राहक को जवाब लिखें...' : 'Type your reply to the customer...'}
                    className="flex-1 px-4 py-3 rounded-xl border border-[#d0d7de] text-[16px]"
                  />
                  <button
                    type="submit"
                    disabled={sending || !replyText.trim()}
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#14643a] hover:bg-[#0f4f2d] text-white text-[16px] font-semibold cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-4 h-4" aria-hidden="true" />
                    <span>{lang === 'hi' ? 'भेजें' : 'Send'}</span>
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
