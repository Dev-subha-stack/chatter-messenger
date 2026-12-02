import React, { useEffect, useRef, useState } from 'react';
import {
  Bot, Check, ChevronDown, Copy, LoaderCircle, MessageCircle,
  Plus, Send, Sparkles, Trash2, X
} from 'lucide-react';
import { supabase } from './supabase';
import './AIChatbot.css';

const welcomePrompts = [
  'Explain a difficult topic in simple words',
  'Help me write or improve something',
  'Brainstorm an app or project idea',
];

function readHistory(userId) {
  if (!userId || typeof window === 'undefined') return [];
  try {
    const value = JSON.parse(window.localStorage.getItem('chatter-ai-chat:' + userId) || '[]');
    if (!Array.isArray(value)) return [];
    return value
      .filter(item => item && (item.role === 'user' || item.role === 'assistant') && typeof item.content === 'string')
      .slice(-40)
      .map((item, index) => ({
        id: item.id || ('saved-' + index),
        role: item.role,
        content: item.content.slice(0, 5000),
      }));
  } catch {
    return [];
  }
}

function makeId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export default function AIChatbot({ user }) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState(() => readHistory(user?.id));
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copiedId, setCopiedId] = useState('');
  const scrollRef = useRef(null);
  const inputRef = useRef(null);
  const activeUserId = user?.id;

  useEffect(() => {
    setMessages(readHistory(activeUserId));
    setDraft('');
    setError('');
  }, [activeUserId]);

  useEffect(() => {
    if (!activeUserId) return;
    try {
      window.localStorage.setItem(
        'chatter-ai-chat:' + activeUserId,
        JSON.stringify(messages.slice(-40).map(({ role, content, id }) => ({ role, content, id })))
      );
    } catch {
      setError('This browser could not save your chat history.');
    }
  }, [messages, activeUserId]);

  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => {
      if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      inputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, messages, busy]);

  useEffect(() => {
    if (!open) return undefined;
    const closeOnEscape = event => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [open]);

  const sendMessage = async (overrideText) => {
    const text = String(overrideText ?? draft).trim();
    if (!text || busy || !activeUserId) return;
    if (text.length > 3500) {
      setError('Please keep each message under 3,500 characters.');
      return;
    }
    if (!supabase) {
      setError('Chatter is not connected to its server right now.');
      return;
    }

    const nextMessages = [...messages, { id: makeId(), role: 'user', content: text }];
    setMessages(nextMessages);
    setDraft('');
    setError('');
    setBusy(true);

    try {
      const payload = nextMessages.slice(-12).map(item => ({
        role: item.role,
        content: item.content,
      }));
      const { data, error: invokeError } = await supabase.functions.invoke('chatter-ai', {
        body: { messages: payload },
      });

      if (invokeError) {
        let serverMessage = '';
        try {
          const response = invokeError.context;
          if (response && typeof response.json === 'function') {
            const body = await response.json();
            serverMessage = body?.error || '';
          }
        } catch {
          // Use the SDK error message when the response body is not JSON.
        }
        throw new Error(serverMessage || invokeError.message || 'The AI service could not be reached.');
      }
      if (data?.error) throw new Error(data.error);
      if (!data?.reply || typeof data.reply !== 'string') {
        throw new Error('The AI returned an empty response. Please try again.');
      }
      setMessages(current => [...current, { id: makeId(), role: 'assistant', content: data.reply }]);
    } catch (sendError) {
      setError(sendError?.message || 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
      window.setTimeout(() => inputRef.current?.focus(), 40);
    }
  };

  const clearChat = () => {
    if (busy) return;
    setMessages([]);
    setError('');
    setDraft('');
  };

  const copyMessage = async message => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopiedId(message.id);
      window.setTimeout(() => setCopiedId(''), 1400);
    } catch {
      setError('Could not copy this message on your browser.');
    }
  };

  const submit = event => {
    event.preventDefault();
    sendMessage();
  };

  return (
    <>
      <button
        type="button"
        className={'chatter-ai-launcher' + (open ? ' is-open' : '')}
        onClick={() => setOpen(value => !value)}
        aria-label={open ? 'Close Chatter AI' : 'Open Chatter AI assistant'}
        aria-expanded={open}
      >
        {open ? <X size={19} /> : <Sparkles size={19} />}
        <span>{open ? 'Close' : 'Chatter AI'}</span>
        {!open && <i className="chatter-ai-launcher-dot" />}
      </button>

      {open && (
        <section className="chatter-ai-panel" role="dialog" aria-modal="false" aria-label="Chatter AI assistant">
          <header className="chatter-ai-header">
            <div className="chatter-ai-brand">
              <div className="chatter-ai-avatar"><Sparkles size={18} /></div>
              <div>
                <strong>Chatter AI</strong>
                <span><i /> Ready to help</span>
              </div>
            </div>
            <div className="chatter-ai-header-actions">
              <button type="button" onClick={clearChat} disabled={busy || messages.length === 0} title="Clear conversation" aria-label="Clear conversation">
                <Trash2 size={16} />
              </button>
              <button type="button" onClick={() => setOpen(false)} title="Minimise" aria-label="Minimise Chatter AI">
                <ChevronDown size={19} />
              </button>
            </div>
          </header>

          <div className="chatter-ai-messages" ref={scrollRef} aria-live="polite">
            {messages.length === 0 ? (
              <div className="chatter-ai-welcome">
                <div className="chatter-ai-welcome-icon"><Bot size={26} /></div>
                <span className="chatter-ai-eyebrow">YOUR AI COMPANION</span>
                <h3>Hey{user?.user_metadata?.display_name ? ', ' + user.user_metadata.display_name.split(' ')[0] : ''}.</h3>
                <p>What are we figuring out today?</p>
                <div className="chatter-ai-suggestions">
                  {welcomePrompts.map(prompt => (
                    <button type="button" key={prompt} onClick={() => sendMessage(prompt)} disabled={busy}>{prompt}<span>↗</span></button>
                  ))}
                </div>
              </div>
            ) : messages.map(message => (
              <article className={'chatter-ai-message ' + message.role} key={message.id}>
                {message.role === 'assistant' && <div className="chatter-ai-message-avatar"><Sparkles size={13} /></div>}
                <div className="chatter-ai-message-content">
                  <div className="chatter-ai-bubble">{message.content}</div>
                  {message.role === 'assistant' && (
                    <button type="button" className="chatter-ai-copy" onClick={() => copyMessage(message)} aria-label="Copy AI response">
                      {copiedId === message.id ? <Check size={12} /> : <Copy size={12} />}
                      {copiedId === message.id ? 'Copied' : 'Copy'}
                    </button>
                  )}
                </div>
              </article>
            ))}
            {busy && (
              <div className="chatter-ai-typing">
                <div className="chatter-ai-message-avatar"><Sparkles size={13} /></div>
                <span><i /><i /><i /></span>
                <small>Thinking…</small>
              </div>
            )}
          </div>

          {error && (
            <div className="chatter-ai-error" role="alert">
              <span>{error}</span>
              <button type="button" onClick={() => setError('')} aria-label="Dismiss error"><X size={13} /></button>
            </div>
          )}

          <form className="chatter-ai-composer" onSubmit={submit}>
            <textarea
              ref={inputRef}
              value={draft}
              onChange={event => { setDraft(event.target.value); if (error) setError(''); }}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  sendMessage();
                }
              }}
              placeholder="Ask Chatter AI anything…"
              rows={1}
              maxLength={3500}
              aria-label="Message Chatter AI"
              disabled={busy}
            />
            <button type="submit" disabled={busy || !draft.trim()} aria-label="Send message">
              {busy ? <LoaderCircle size={17} className="chatter-ai-spin" /> : <Send size={17} />}
            </button>
          </form>
          <footer className="chatter-ai-footer">
            <span><MessageCircle size={11} /> Saved on this device</span>
            <span>AI can make mistakes</span>
          </footer>
        </section>
      )}
    </>
  );
}
