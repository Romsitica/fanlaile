import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from '../auth';
import { ToastProvider } from '../ui';
import Login from '../pages/Login.jsx';
import Forgot from '../pages/Forgot.jsx';
import Admin from '../pages/Admin.jsx';
import '../styles.css';
import '../design/base.css';
import '../design/public.css';
import '../design/desk.css';
import '../design/admin.css';

/* 管理员端独立页面：部署在 /fanlaile-admin/ 子区 */
createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter basename="/fanlaile-admin">
      <AuthProvider>
        <ToastProvider>
          <Routes>
            <Route path="/" element={<Admin />} />
            <Route path="/login" element={<Login mode="admin" />} />
            <Route path="/forgot" element={<Forgot />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
