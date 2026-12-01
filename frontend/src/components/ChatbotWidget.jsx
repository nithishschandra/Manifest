import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Bot, MessageCircle, RotateCcw, Send, X } from 'lucide-react'
import api, { getErrorMessage } from '../api/client'
import { useAuth } from '../context/AuthContext'

const WELCOME = {
  role: 'assistant',
  content: 'Hi! Ask me about Shoply products, pricing, stock, or Chennai delivery.',
}

export default function ChatbotWidget() {
  const { isAdmin } = useAuth()
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState({ enabled: true, configured: false })
  const [messages, setMessages] = useState([WELCOME])
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const endRef = useRef(null)

  function refreshStatus() {
    api
      .get('/chatbot/status')
      .then((r) => setStatus(r.data))
      .catch(() => {})
  }

  useEffect(() => {
    refreshStatus()
  }, [pathname])

  useEffect(() => {
    if (open) {
      refreshStatus()
      endRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
  }, [open, messages.length])

  if (!status.enabled && !isAdmin) return null

  async function sendMessage(e) {
    e.preventDefault()
    const text = input.trim()
    if (!text || sending) return

    const nextMessages = [...messages, { role: 'user', content: text }]
    setMessages(nextMessages)
    setInput('')
    setError('')
    setSending(true)

    try {
      const history = nextMessages.slice(-16).map(({ role, content }) => ({ role, content }))
      const r = await api.post('/chatbot/message', { messages: history })
      setMessages((prev) => [...prev, { role: 'assistant', content: r.data.reply }])
    } catch (err) {
      setError(getErrorMessage(err, 'Could not get a reply from the assistant.'))
    } finally {
      setSending(false)
    }
  }

  function resetChat() {
    setMessages([WELCOME])
    setError('')
  }

  return (
    <div className="fixed bottom-5 right-5 z-40">
      {open ? (
        <section
          aria-label="Store chatbot"
          className="card flex h-[480px] w-[min(370px,calc(100vw-2.5rem))] flex-col overflow-hidden"
        >
          <header className="flex items-center justify-between border-b px-4 py-3">
            <div className="flex items-center gap-2.5">
              <span className="rounded-lg bg-indigo-500/20 p-1.5 text-brand">
                <Bot size={18} />
              </span>
              <div>
                <h2 className="text-sm font-bold leading-tight">Shoply Assistant</h2>
                <span className="text-[11px] text-slate-400">
                  {!status.enabled
                    ? 'Disabled for shoppers'
                    : status.configured
                      ? 'Online'
                      : 'Setup needed'}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={resetChat}
                className="icon-btn"
                title="Clear conversation"
                aria-label="Clear conversation"
              >
                <RotateCcw size={15} />
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="icon-btn"
                title="Close chat"
                aria-label="Close chat"
              >
                <X size={16} />
              </button>
            </div>
          </header>

          {!status.configured && (
            <div className="border-b bg-[#211d37] px-4 py-2.5 text-xs text-[#d1c8ff]">
              Chatbot API key is not configured yet.
              {isAdmin && (
                <>
                  {' '}
                  <Link
                    to="/admin/chatbot"
                    onClick={() => setOpen(false)}
                    className="font-bold underline"
                  >
                    Configure in Admin → Chatbot
                  </Link>
                </>
              )}
            </div>
          )}

          <div className="flex-1 space-y-3 overflow-y-auto p-4 text-sm">
            {messages.map((m, i) => (
              <div
                key={i}
                className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[84%] whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 leading-relaxed ${
                    m.role === 'user'
                      ? 'bg-[#635bff] text-white'
                      : 'border bg-[#171922] text-[#e6e6ec]'
                  }`}
                >
                  {m.content}
                </div>
              </div>
            ))}
            {sending && (
              <div className="flex justify-start">
                <div className="rounded-2xl border bg-[#171922] px-3.5 py-2 text-xs text-slate-400">
                  Thinking...
                </div>
              </div>
            )}
            <div ref={endRef} />
          </div>

          {error && (
            <div className="mx-3 mb-2 rounded-xl border border-[#70303f] bg-[#351820] px-3 py-2 text-xs text-[#ffc0ca]">
              {error}
            </div>
          )}

          <form onSubmit={sendMessage} className="flex items-center gap-2 border-t p-3">
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={status.configured ? 'Ask about products or orders...' : 'Add an API key in Admin to chat'}
              disabled={sending}
              className="field py-2.5 text-sm"
              aria-label="Chat message"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              className="primary shrink-0 px-3 py-2.5"
              aria-label="Send message"
            >
              <Send size={16} />
            </button>
          </form>
        </section>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="primary rounded-full px-4 py-3 shadow-lg"
          aria-label="Open chatbot"
        >
          <MessageCircle size={18} />
          <span>Chat</span>
        </button>
      )}
    </div>
  )
}
