import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from '../auth';
import { RequireRole, ToastProvider } from '../ui';
import Login from '../pages/Login.jsx';
import Forgot from '../pages/Forgot.jsx';
import RiderApply from '../pages/RiderApply.jsx';
import RiderHome from '../pages/RiderHome.jsx';
import '../styles.css';

/* 外卖员端独立页面：部署在 /fanlaile-rider/ 子区 */
createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter basename="/fanlaile-rider">
      <AuthProvider>
        <ToastProvider>
          <Routes>
            <Route
              path="/"
              element={
                <RequireRole roles={['rider']}>
                  <RiderHome />
                </RequireRole>
              }
            />
            <Route path="/login" element={<Login mode="rider" />} />
            <Route path="/apply" element={<RiderApply />} />
            <Route path="/forgot" element={<Forgot />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
