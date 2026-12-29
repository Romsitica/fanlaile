import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth';
import { api } from '../api';
import { CAT_ICONS, Icon } from '../icons';
import { UserTop, useToast } from '../ui';

/* 原型素材已嵌入服务器 /fanlaile/media/demo/（分类图标来自 Fluent Emoji） */
const CATEGORY_ICONS = {
  '': '/fanlaile/media/demo/icons/e18.webp',
  中式快餐: '/fanlaile/media/demo/icons/e12.webp',
  盖浇饭: '/fanlaile/media/demo/icons/e17.webp',
  面食粉面: '/fanlaile/media/demo/icons/e1.webp',
  炸鸡汉堡: '/fanlaile/media/demo/icons/e0.webp',
  饮品甜品: '/fanlaile/media/demo/icons/e3.webp',
  烧烤夜宵: '/fanlaile/media/demo/icons/e13.webp',
  轻食沙拉: '/fanlaile/media/demo/icons/e5.webp',
  甜品烘焙: '/fanlaile/media/demo/icons/e4.webp',
  日料寿司: '/fanlaile/media/demo/icons/e7.webp',
  饺子馄饨: '/fanlaile/media/demo/icons/e8.webp',
};

export default function Home() {
  const toast = useToast();
  const { user } = useAuth();
  const [sort, setSort] = useState('personal');
  const customer = user?.role === 'customer' ? user.id : null;
  const mode = !customer && sort === 'favorites' ? 'personal' : sort;
  const [shops, setShops] = useState([]);
  const [categories, setCategories] = useState([]);
  const [category, setCategory] = useState('');
  const [keyword, setKeyword] = useState('');
  const [query, setQuery] = useState({ category: '', keyword: '' });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const params = new URLSearchParams({ sort: mode });
    if (query.category) params.set('category', query.category);
    if (query.keyword) params.set('keyword', query.keyword);
    api
      .get('/shops?' + params.toString())
      .then((res) => {
        if (!alive) return;
        setShops(res.shops || []);
        setCategories(Array.from(new Set(res.categories || [])));
      })
      .catch((e) => toast(e.message, 'error'))
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [query, toast, mode, customer]);

  const doSearch = (e) => {
    e.preventDefault();
    setQuery({ category, keyword: keyword.trim() });
  };

  const pickCategory = (cat) => {
    setCategory(cat);
    setQuery({ category: cat, keyword: keyword.trim() });
  };

  const clearFilter = () => {
    setKeyword('');
    setCategory('');
    setQuery({ category: '', keyword: '' });
  };

  const filtering = Boolean(query.keyword || category);

  return (
    <>
      <UserTop active="home" />
      <div className="fl-page fl-page-wide fl-home">
        <section className="fl-hero fl-home-hero">
          <div className="fl-hero-text">
            <span className="fl-hero-eyebrow">附近好味道，热乎送到家</span>
            <h1>
              今天想吃<span>什么？</span>
            </h1>
            <form className="fl-hero-search" onSubmit={doSearch}>
              <Icon name="search" size={21} />
              <input
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="搜索饭店名称、品类或招牌菜"
                aria-label="搜索饭店或菜品"
              />
              {keyword ? (
                <button type="button" className="fl-hero-clear" aria-label="清空" onClick={() => setKeyword('')}>
                  <Icon name="x" size={16} />
                </button>
              ) : null}
              <button type="submit" className="fl-btn fl-btn-primary">
                搜索
              </button>
            </form>
            {categories.length ? (
              <div className="fl-hero-quick">
                <span>热门搜索</span>
                {categories.slice(0, 4).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      setKeyword(cat);
                      setCategory('');
                      setQuery({ category: '', keyword: cat });
                    }}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <div className="fl-hero-art" aria-hidden="true">
            <span className="fl-hero-ring" />
            <img className="fl-hero-bowl2" src="/fanlaile/media/demo/hero/cut5.webp" alt="" />
            <img className="fl-hero-bowl1" src="/fanlaile/media/demo/hero/cut6.webp" alt="" />
            <img className="fl-hero-plate" src="/fanlaile/media/demo/hero/cut62.webp" alt="" />
          </div>
        </section>

        <section className="fl-cat-bar">
          <button
            type="button"
            className={'fl-cat-item' + (category === '' ? ' is-active' : '')}
            onClick={() => pickCategory('')}
          >
            <span className="fl-cat-ico has-img">
              <img className="fl-cat-img" src={CATEGORY_ICONS['']} alt="" />
            </span>
            <span>全部</span>
          </button>
          {categories.map((cat, idx) => (
            <button
              key={cat}
              type="button"
              className={'fl-cat-item' + (category === cat ? ' is-active' : '')}
              onClick={() => pickCategory(cat)}
            >
              {CATEGORY_ICONS[cat] ? (
                <span className="fl-cat-ico has-img">
                  <img className="fl-cat-img" src={CATEGORY_ICONS[cat]} alt="" />
                </span>
              ) : (
                <span className={'fl-cat-ico is-c' + (idx % 4)}>
                  <Icon name={CAT_ICONS[idx % CAT_ICONS.length]} size={21} />
                </span>
              )}
              <span>{cat}</span>
            </button>
          ))}
        </section>

        <div className="ai-sort" aria-label="商家排序">
          {[['personal', '为你推荐'], ['sales', '近30天销量'], ...(customer ? [['favorites', '我的收藏']] : [])].map(([key, label]) => (
            <button type="button" key={key} aria-pressed={mode === key} onClick={() => setSort(key)}>{label}</button>
          ))}
        </div>
        <div className="fl-list-title">
          <h2>
            {query.keyword ? `“${query.keyword}” 的搜索结果` : category || '附近好店'}
            {!filtering ? <em>共 {shops.length} 家</em> : null}
          </h2>
          {filtering ? (
            <button type="button" className="fl-link-btn" onClick={clearFilter}>
              查看全部 <Icon name="x" size={12} />
            </button>
          ) : null}
        </div>

        {loading ? (
          <div className="fl-card fl-loading-card">
            <Icon name="clock" size={20} />
            <span>正在加载饭店…</span>
          </div>
        ) : !shops.length && mode === 'favorites' ? (
          <div className="fl-card fl-empty-card">
            <h2>{filtering ? '收藏中没有匹配的店铺' : '还没有收藏店铺'}</h2>
            <p>在店铺页点「收藏店铺」，下次就能在这里找到它。</p>
            <button className="fl-btn fl-btn-primary" onClick={() => { clearFilter(); setSort('personal'); }}>去发现好店</button>
          </div>
        ) : !shops.length ? (
          <div className="fl-card fl-empty-card fl-empty-v2">
            <span className="fl-empty-ico">
              <Icon name="store" size={30} />
            </span>
            <h2>{filtering ? '没有匹配的饭店' : '暂时还没有已认证的饭店'}</h2>
            <p className="fl-muted">
              {filtering ? '换个关键词或分类试试，或返回查看全部饭店。' : '饭店入驻并通过平台审核后会出现在这里。'}
            </p>
            <div className="fl-actions" style={{ justifyContent: 'center' }}>
              {filtering ? (
                <button type="button" className="fl-btn fl-btn-primary" onClick={clearFilter}>
                  查看全部饭店
                </button>
              ) : null}
              <a className="fl-btn fl-btn-ghost" href="/fanlaile-merchant/apply">
                我要开店
              </a>
              <a className="fl-btn fl-btn-ghost" href="/fanlaile-rider/apply">
                成为骑手
              </a>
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
                    <span className="fl-shop-cover-fallback">
                      <Icon name="store" size={30} />
                      {shop.name}
                    </span>
                  )}
                  <span className="fl-shop-duration">
                    <Icon name="clock" size={13} />
                    {shop.businessHours || '营业时间以门店为准'}
                  </span>
                </div>
                <div className="fl-shop-body">
                  <div className="fl-shop-head">
                    <h3>{shop.name}</h3>
                    <p className="ai-why">{shop.reason}</p>
                    <span className="fl-tag fl-tag-approved">已认证</span>
                  </div>
                  <div className="fl-shop-meta">
                    <span className="fl-rating">
                      <Icon name="star" size={15} fill="currentColor" />
                      {shop.ratingCount ? shop.ratingAvg.toFixed(1) : '暂无评分'}
                      {shop.ratingCount ? `（${shop.ratingCount}）` : ''}
                    </span>
                    <span className="fl-shop-dot">·</span>
                    <span>{shop.category}</span>
                  </div>
                  <p className="fl-shop-addr">
                    <Icon name="mapPin" size={14} />
                    {shop.address}
                  </p>
                  {shop.description ? <p className="fl-shop-desc">{shop.description}</p> : null}
                  <div className="fl-shop-foot">
                    <span className="fl-deals">
                      <span>在线点餐</span>
                      <span>已认证饭店</span>
                    </span>
                    <span className="fl-go">
                      进店看看 <Icon name="chevronRight" size={14} />
                    </span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}

        <footer className="fl-footer">
          <span>饭来了 · 用户端</span>
          <Link to="/register">食客实名注册</Link>
          <a href="/fanlaile-merchant/apply">饭店入驻</a>
          <a href="/fanlaile-rider/apply">骑手申请</a>
        </footer>
      </div>
    </>
  );
}
