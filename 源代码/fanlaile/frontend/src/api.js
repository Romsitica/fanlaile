/* 四端同源独立登录：按当前子区隔离令牌，避免一端登录后串到其他端 */
const END_SCOPES = [
  ['/fanlaile-user', 'user'],
  ['/fanlaile-merchant', 'merchant'],
  ['/fanlaile-rider', 'rider'],
  ['/fanlaile-admin', 'admin'],
];

function currentEndScope() {
  const path = typeof window !== 'undefined' ? window.location.pathname : '';
  const hit = END_SCOPES.find(([prefix]) => path.startsWith(prefix));
  return hit ? hit[1] : 'shared';
}

export const TOKEN_KEY = 'fl_token_' + currentEndScope();

export const getToken = () => {
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch (e) {
    return '';
  }
};

export const setToken = (token) => {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch (e) {
    /* 隐私模式忽略 */
  }
};

async function request(method, path, data) {
  const headers = { 'Content-Type': 'application/json' };
  const token = getToken();
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch('/fanlaile/api' + path, {
    method,
    headers,
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  let body = {};
  try {
    body = await res.json();
  } catch (e) {
    body = {};
  }
  if (res.status === 401) setToken('');
  if (!res.ok || body.ok === false) {
    const error = new Error(body.error || `请求失败（${res.status}）`);
    error.status = res.status;
    throw error;
  }
  return body;
}

export const api = {
  get: (path) => request('GET', path),
  post: (path, data) => request('POST', path, data || {}),
  put: (path, data) => request('PUT', path, data || {}),
};

export async function uploadFile(file) {
  const form = new FormData();
  form.append('file', file);
  const token = getToken();
  const res = await fetch('/fanlaile/api/upload', {
    method: 'POST',
    headers: token ? { Authorization: 'Bearer ' + token } : {},
    body: form,
  });
  let body = {};
  try {
    body = await res.json();
  } catch (e) {
    body = {};
  }
  if (!res.ok || body.ok === false) {
    throw new Error(body.error || '上传失败');
  }
  return body.url;
}
