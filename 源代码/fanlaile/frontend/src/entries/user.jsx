import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from '../auth';
import { RequireRole, ToastProvider } from '../ui';
import Home from '../pages/Home.jsx';
import Login from '../pages/Login.jsx';
import Register from '../pages/Register.jsx';
import Forgot from '../pages/Forgot.jsx';
import ShopDetail from '../pages/ShopDetail.jsx';
import Checkout from '../pages/Checkout.jsx';
import Pay from '../pages/Pay.jsx';
import Orders from '../pages/Orders.jsx';
import Review from '../pages/Review.jsx';
import '../styles.css';
import '../design/base.css';
import '../design/public.css';
import '../design/market.css';
import '../design/ordering.css';

/* 用户端独立页面：部署在 /fanlaile-user/ 子区 */
createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter basename="/fanlaile-user">
      <AuthProvider>
        <ToastProvider>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/login" element={<Login mode="user" />} />
            <Route path="/register" element={<Register />} />
            <Route path="/forgot" element={<Forgot />} />
            <Route path="/shops/:id" element={<ShopDetail />} />
            <Route
              path="/checkout/:shopId"
              element={
                <RequireRole roles={['customer']}>
                  <Checkout />
                </RequireRole>
              }
            />
            <Route
              path="/pay/:id"
              element={
                <RequireRole roles={['customer']}>
                  <Pay />
                </RequireRole>
              }
            />
            <Route
              path="/orders"
              element={
                <RequireRole roles={['customer']}>
                  <Orders />
                </RequireRole>
              }
            />
            <Route
              path="/review/:orderId"
              element={
                <RequireRole roles={['customer']}>
                  <Review />
                </RequireRole>
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
