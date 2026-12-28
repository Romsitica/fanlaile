import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from '../auth';
import { RequireRole, ToastProvider } from '../ui';
import Login from '../pages/Login.jsx';
import Forgot from '../pages/Forgot.jsx';
import MerchantApply from '../pages/MerchantApply.jsx';
import MerchantHome from '../pages/MerchantHome.jsx';
import '../styles.css';

/* 商户端独立页面：部署在 /fanlaile-merchant/ 子区 */
createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter basename="/fanlaile-merchant">
      <AuthProvider>
        <ToastProvider>
          <Routes>
            <Route
              path="/"
              element={
                <RequireRole roles={['merchant']}>
                  <MerchantHome />
                </RequireRole>
              }
            />
            <Route path="/login" element={<Login mode="merchant" />} />
            <Route path="/apply" element={<MerchantApply />} />
            <Route path="/forgot" element={<Forgot />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
