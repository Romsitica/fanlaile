import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { homeFor, useAuth } from '../auth';
import { useToast } from '../ui';
import { fmtMoney } from '../utils';

export default function Home() {
  const toast = useToast();
  const { user, ready, logout } = useAuth();
  const [shops, setShops] = useState([]);
  const [categories, setCategories] = useState([]);
  const [category, setCategory] = useState('');
  const [keyword, setKeyword] = useState('');
  const [query, setQuery] = useState({ category: '', keyword: '' });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const params = new URLSearchParams();
    if (query.category) params.set('category', query.category);
    if (query.keyword) params.set('keyword', query.keyword);
    api
      .get('/shops?' + params.toString())
      .then((res) => {
        if (!alive) return;
        setShops(res.shops || []);
        setCategories(res.categories || []);
      })
      .catch((e) => toast(e.message, 'error'))
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [query, toast]);

  const doLogout = async () => {
    await logout();
    toast('已退出登录', 'ok');
  };

  return (
    <div className="fl-page fl-page-wide">
      <div className="fl-topbar">
        <div className="fl-brand-inline">饭来了 · 用户端</div>
        <div className="fl-topbar-right">
          {ready && user ? (
            <>
              <span className="fl-user-chip">{user.nickname}</span>
              {user.role === 'customer' ? (
                <Link className="fl-btn fl-btn-primary fl-btn-sm" to="/orders">
                  我的订单
                </Link>
              ) : null}
              {user.role !== 'customer' ? (
                <button
                  type="button"
                  className="fl-btn fl-btn-ghost fl-btn-sm"
                  onClick={() => {
                    window.location.href = homeFor(user);
                  }}
                >
                  进入工作台
                </button>
              ) : null}
              <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={doLogout}>
                退出
              </button>
            </>
          ) : (
            <>
              <Link className="fl-btn fl-btn-ghost fl-btn-sm" to="/login">
                登录
              </Link>
              <Link className="fl-btn fl-btn-primary fl-btn-sm" to="/register">
                注册
              </Link>
            </>
          )}
        </div>
      </div>

      <div className="fl-hero fl-hero-sm">
        <span className="fl-badge">今日外卖</span>
        <h1>附近好味，马上就到</h1>
        <p>挑选已认证的饭店，看看今日菜单</p>
      </div>

      <div className="fl-search-row">
        <input
          className="fl-input"
          placeholder="搜索饭店名称、品类或招牌菜"
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') setQuery((q) => ({ ...q, keyword: keyword.trim() }));
          }}
        />
        <button
          type="button"
          className="fl-btn fl-btn-primary"
          onClick={() => setQuery((q) => ({ ...q, keyword: keyword.trim() }))}
        >
          搜索
        </button>
      </div>

      <div className="fl-tabs">
        <button
          type="button"
          className={'fl-chip' + (category === '' ? ' is-active' : '')}
          onClick={() => {
            setCategory('');
            setQuery({ category: '', keyword: keyword.trim() });
          }}
        >
          全部
        </button>
        {categories.map((cat) => (
          <button
            key={cat}
            type="button"
            className={'fl-chip' + (category === cat ? ' is-active' : '')}
            onClick={() => {
              setCategory(cat);
              setQuery({ category: cat, keyword: keyword.trim() });
            }}
          >
            {cat}
          </button>
        ))}
      </div>

      {loading ? (
        <p className="fl-muted">正在加载饭店…</p>
      ) : !shops.length ? (
        <div className="fl-card fl-empty-card">
          <h2>暂时还没有已认证的饭店</h2>
          <p className="fl-muted">饭店入驻并通过平台审核后会出现在这里。</p>
          <div className="fl-links">
            <a href="/fanlaile-merchant/apply">我要开店</a>
            <a href="/fanlaile-rider/apply">成为骑手</a>
          </div>
        </div>
      ) : (
        <div className="fl-shop-grid">
          {shops.map((shop) => (
            <Link key={shop.id} to={'/shops/' + shop.id} className="fl-shop-card">
              <div className="fl-shop-cover">
                {shop.coverUrl ? (
                  <img src={shop.coverUrl} alt={shop.name} />
                ) : (
                  <span className="fl-shop-cover-name">{shop.name}</span>
                )}
              </div>
              <div className="fl-shop-body">
                <div className="fl-list-head">
                  <b>{shop.name}</b>
                  <span className="fl-tag fl-tag-approved">已认证</span>
                </div>
                <p className="fl-meta">
                  {shop.category} · {shop.businessHours || '营业时间以门店为准'}
                </p>
                <p className="fl-meta">{shop.address}</p>
                {shop.description ? <p className="fl-meta fl-clamp2">{shop.description}</p> : null}
                <div className="fl-shop-foot">
                  <span className="fl-rating">
                    ★ {shop.ratingCount ? shop.ratingAvg.toFixed(1) : '暂无评分'}
                    {shop.ratingCount ? `（${shop.ratingCount}）` : ''}
                  </span>
                  <span className="fl-go">进店看看 ›</span>
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}

      <div className="fl-card">
        <p className="fl-muted">
          还没有账号？<Link to="/register" className="fl-inline-link">食客实名注册</Link>
          {' · '}
          <a href="/fanlaile-merchant/apply" className="fl-inline-link">饭店入驻</a>
          {' · '}
          <a href="/fanlaile-rider/apply" className="fl-inline-link">骑手申请</a>
        </p>
      </div>
    </div>
  );
}
