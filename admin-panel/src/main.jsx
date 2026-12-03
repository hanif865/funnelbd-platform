import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import { AuthProvider } from './auth.jsx';
import './styles.css';
import { registerServiceWorker } from './push.js';

// Installable app + push alerts. A tap on an alert while the app is open
// moves the page there (full load keeps it simple and always fresh).
registerServiceWorker((url) => { window.location.href = url; });

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {/* base '/admin/' → router basename '/admin' so links resolve in prod. */}
    <BrowserRouter basename="/admin">
      <AuthProvider>
        <App />
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>
);
