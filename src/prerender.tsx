import { renderToString } from 'react-dom/server';
import { App } from './App';

/** Crawlers and link previews get the CV without running scripts. */
export const html = () => renderToString(<App />);
