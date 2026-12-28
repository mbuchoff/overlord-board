import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { FilePage, fileRouteOf } from './FileView.jsx';
import './index.css';

// A file an agent linked opens in a tab of its own (#/file/<agent>?path=…),
// showing only that file; every other address is the board.
function Root() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const onHash = () => setHash(location.hash);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const file = fileRouteOf(hash);
  return file ? <FilePage {...file} /> : <App />;
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
