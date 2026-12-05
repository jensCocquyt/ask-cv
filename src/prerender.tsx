import { renderToString } from 'react-dom/server';
import { App } from './App';

/** The page as HTML, for build/prerender.mjs: crawlers and link previews get the CV without running scripts. */
export const html = () => renderToString(<App />);
