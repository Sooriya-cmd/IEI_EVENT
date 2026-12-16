import React from 'react';
import ReactDOM from 'react-dom/client';
import { OperationBlackoutBackground } from './components/OperationBlackoutBackground';
import { AdminPage } from './pages/AdminPage';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <div className="min-h-screen bg-base text-ink-primary relative">
      <OperationBlackoutBackground zIndex={0} />
      <AdminPage />
    </div>
  </React.StrictMode>
);
