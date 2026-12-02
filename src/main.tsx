import React from 'react';
import ReactDOM from 'react-dom/client';
import '../index.css';
import App from './App';
import { AuthProvider } from './contexts/AuthContext';
import { dataService } from './services/dataService';

dataService.initializeDatabase().catch((err) => {
  console.warn('Database initialization note:', err);
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AuthProvider>
      <App />
    </AuthProvider>
  </React.StrictMode>
);
