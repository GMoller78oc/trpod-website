import { StrictMode } from 'react';
import { renderToString } from 'react-dom/server';
import App from './App';

/** Renders the page to static HTML at build time so crawlers that don't run JavaScript can read it. */
export function render() {
  return renderToString(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
