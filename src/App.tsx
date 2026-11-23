import { Chat } from './chat/Chat';

// Placeholder home screen for the repository skeleton (MIL-15).
// The real CV page is MIL-23; the copy here comes from docs/content.yaml (identity)
// and stays marked "confirm" there until Jens approves it.
export function App() {
  return (
    <Chat>
      <div className="page">
        <header className="top-bar">
          <p className="eyebrow">Senior software engineer · Ghent, Belgium</p>
        </header>
        <main className="header">
          <h1 className="name">Jens Cocquyt</h1>
          <p className="intro">Ten years of building web platforms with Angular, TypeScript and Azure.</p>
        </main>
      </div>
    </Chat>
  );
}
