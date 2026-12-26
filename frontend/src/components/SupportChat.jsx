import { useState } from 'react';
import { useSession } from '../api/session.js';
import { useAction } from '../hooks.js';
import { ErrorNote } from './ErrorNote.jsx';

const SOURCES = { ai: 'AI answer', template: 'Automatic answer' };

export function SupportChat({ orderId }) {
  const { api } = useSession();
  const [question, setQuestion] = useState('');
  const [messages, setMessages] = useState([]);
  const ask = useAction(async () => {
    const { answer, source } = await api.post('/api/support/ask', { order_id: orderId, question });
    setMessages((all) => [...all, { id: all.length, question, answer, source }]);
    setQuestion('');
  });

  return (
    <section className="card">
      <h2>Ask about this order</h2>
      <div aria-live="polite">
        {messages.map((message) => (
          <div key={message.id} className="chat">
            <p className="mine">{message.question}</p>
            <p className="theirs">
              {message.answer}
              <small className="muted">{SOURCES[message.source]}</small>
            </p>
          </div>
        ))}
      </div>
      <form
        className="row"
        onSubmit={(event) => {
          event.preventDefault();
          ask.run();
        }}
      >
        <input
          className="grow"
          aria-label="Your question"
          placeholder="Where is my order?"
          required
          maxLength={1000}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
        />
        <button type="submit" className="primary" disabled={ask.pending || !question.trim()}>
          {ask.pending ? 'Asking…' : 'Ask'}
        </button>
      </form>
      <ErrorNote error={ask.error} />
    </section>
  );
}
