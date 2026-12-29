import { useState, useEffect, useRef } from 'react';
import { MessagesSquare, MessageCircle, SendHorizontal, Heart } from 'lucide-react';

export default function Chat({ messages, onSend, username, isAdmin = false, disabled = false }) {
  const [input, setInput] = useState('');
  const bottomRef = useRef(null);

  // Auto-scroll to latest message
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  function handleSend() {
    const text = input.trim();
    if (!text || disabled) return;
    onSend(text);
    setInput('');
  }

  function fmtTime(iso) {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  return (
    <div className={`chatx ${isAdmin ? 'is-admin' : ''}`}>
      {/* Header */}
      <div className="chatx-head">
        <div className="chatx-title">
          <span className="chatx-title-icon"><MessagesSquare size={16} /></span>
          <div>
            <strong>Live chat</strong>
            <span>{disabled ? 'Opens when the stream starts' : 'Be kind · say hello'}</span>
          </div>
        </div>
        <span className="chatx-count mono">{messages.length}</span>
      </div>

      {/* Messages */}
      <div className="chatx-messages">
        {messages.length === 0 ? (
          <div className="chatx-empty">
            <span className="chatx-empty-icon"><MessageCircle size={20} strokeWidth={1.5} /></span>
            <p>Be the first to say something</p>
            <span>{disabled ? 'Chat unlocks when Loyadham goes live.' : 'Your message will appear for everyone watching.'}</span>
          </div>
        ) : (
          messages.map(msg => (
            <div
              key={msg.id}
              className={`chatx-msg ${msg.isAdmin ? 'admin-msg' : ''}`}
            >
              <div className="chatx-msg-meta">
                <span className="chatx-msg-name">
                  {msg.username}
                  {msg.isAdmin && <em>Host</em>}
                </span>
                <span className="chatx-msg-time mono">{fmtTime(msg.timestamp)}</span>
              </div>
              <p className="chatx-msg-text">{msg.message}</p>
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <div className="chatx-input-row">
        <input
          id={`chat-input-${isAdmin ? 'admin' : 'viewer'}`}
          className="chatx-field"
          type="text"
          placeholder={disabled ? 'Chat will open when stream starts…' : 'Say something… (Enter)'}
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && handleSend()}
          disabled={disabled}
          maxLength={200}
          aria-label="Chat message"
        />
        <button
          type="button"
          className="chatx-send"
          onClick={handleSend}
          disabled={disabled || !input.trim()}
          title="Send message"
          aria-label="Send message"
        >
          <SendHorizontal size={16} />
        </button>
      </div>
    </div>
  );
}
