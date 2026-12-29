import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth';
import { api } from '../api';
import { Icon } from '../icons';
import { UserTop, useToast } from '../ui';
import { Blank, FoodPhoto } from '../design/controls';
import { SaveShop } from '../design/saved';
import burger from '../design/images/cut0.webp';

const artwork = import.meta.glob('../design/images/e*.webp', {
  import: 'default', eager: true,
});
const iconFor = (id) => artwork['../design/images/e' + id + '.webp'];
const CATEGORY_ICONS = {
  '': 18, 中式快餐: 12, 盖浇饭: 17, 面食粉面: 1, 炸鸡汉堡: 0, 饮品甜品: 3,
  烧烤夜宵: 13, 轻食沙拉: 5, 甜品烘焙: 4, 日料寿司: 7, 饺子馄饨: 8,
};
const SORTS = [
  ['personal', '为你推荐'], ['sales', '近30天销量'], ['rating', '评分优先'], ['count', '评价最多'],
];

function Hero({ categories, query, search, choose }) {
  const [keyword, setKeyword] = useState(query);
  const input = useRef(null);
  useEffect(() => { setKeyword(query); }, [query]);

  return (
    <section className="market-hero">
      <div className="feast" aria-hidden="true">
        <i className="feast-sun" />
        <svg viewBox="0 0 550 300" fill="none">
          <g stroke="#fff7d9" strokeWidth="6" strokeLinecap="round">
            <path d="M115 88l-17-19m39 4-7-26M93 110l-25-9M470 198l24-4m-16 25 23 8" />
            <path d="M132 263C211 289 477 231 488 121" strokeWidth="2.5" strokeDasharray="4 10"/>
          </g>
          <path fill="#fff" d="M450 27q4 20 22 23-18 2-22 22-2-20-22-22 20-3 22-23zM35 158q3 15 16 17-13 2-16 17-2-15-16-17 14-2 16-17z"/>
        </svg>
        <img className="feast-side" src={iconFor(30)} alt="" />
        <img className="feast-main" src={burger} alt="" fetchPriority="high" />
        <img className="feast-cherry" src={iconFor(22)} alt="" />
      </div>
      <div className="market-pitch">
        <h1>今天，吃点<span>好的！</span></h1>
        <form className="market-search" role="search" onSubmit={(e) => { e.preventDefault(); search(keyword.trim()); input.current.blur(); }}>
          <Icon name="search" size={22} />
          <input ref={input} value={keyword} onChange={(e) => setKeyword(e.target.value)} maxLength={60}
            placeholder="搜索店名、品类或店铺简介" aria-label="搜索店名、品类或店铺简介" enterKeyHint="search" />
          {keyword && (
            <button type="button" className="market-clear" aria-label="清空关键词"
              onClick={() => { setKeyword(''); if (query) search(''); input.current.focus(); }}>
              <Icon name="x" size={14} />
            </button>
          )}
          <button type="submit" className="search-submit">搜索</button>
        </form>
        <div className="market-quick">
          {categories.length > 0 && <span>想吃点</span>}
          {categories.slice(0, 4).map((cat) => (
            <button key={cat} type="button" onClick={() => { setKeyword(''); choose(cat); }}>{cat}</button>
          ))}
        </div>
      </div>
    </section>
  );
}

function Categories({ list, value, onChange }) {
  if (!list.length) return null;
  return (
    <nav aria-label="美食品类" className="market-types" data-count={list.length}>
      {['', ...list].map((name, i) => (
        <button key={name} type="button" aria-pressed={value === name}
          onClick={(event) => {
            onChange(value === name ? '' : name);
            event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          }}>
          <img src={iconFor(CATEGORY_ICONS[name] ?? [11, 14, 27][i % 3])} alt="" />
          <span>{name || '全部美食'}</span>
        </button>
      ))}
    </nav>
  );
}

function ShopCard({ shop, index, from, selected, pending, onToggle }) {
  return (
    <article className="eatery">
      <Link to={'/shops/' + shop.id} state={{ fromList: from }} className="eatery-link">
        <div className="eatery-cover">
          <FoodPhoto icon="store" src={shop.coverUrl || shop.logoUrl} eager={index < 4} />
          {shop.category && <span>{shop.category}</span>}
        </div>
        <div className="eatery-copy">
          <h3>{shop.name}</h3>
          <div className="eatery-info">
            <strong><Icon name="star" size={15} fill="currentColor" />
              {shop.ratingCount ? Number(shop.ratingAvg).toFixed(1) : '暂无评分'}</strong>
            {!!shop.ratingCount && <span>{shop.ratingCount} 条评价</span>}
            {shop.businessHours && <span><Icon name="clock" size={14} />{shop.businessHours}</span>}
          </div>
          <p className="eatery-addr">
            <Icon name="mapPin" size={14} /><span>{shop.address || '地址详见门店'}</span>
          </p>
          <div className="eatery-hint">
            {shop.reason && <Icon name="sparkles" size={14} />}
            <span title={shop.description}>{shop.reason || shop.description || shop.category}</span>
            <b>进店<Icon name="chevronRight" size={14} /></b>
          </div>
        </div>
      </Link>
      <SaveShop shop={shop} selected={selected} pending={pending} onToggle={onToggle} />
    </article>
  );
}

export default function Home() {
  const { user, ready } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const customer = user?.role === 'customer' ? user.id : null;
  const favorites = params.get('view') === 'saved';
  const keyword = params.get('q') || '';
  const category = params.get('category') || '';
  const sort = SORTS.find(([key]) => key === params.get('sort'))?.[0] || 'personal';
  const mode = favorites ? 'favorites' : sort === 'sales' ? 'sales' : 'personal';
  const [shops, setShops] = useState([]);
  const [categories, setCategories] = useState([]);
  const [saved, setSaved] = useState([]);
  const [pending, setPending] = useState([]);
  const [savingReady, setSavingReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  function filter(changes) {
    const next = new URLSearchParams(params);
    Object.entries(changes).forEach(([name, value]) => {
      if (value) next.set(name, value);
      else next.delete(name);
    });
    setParams(next, { replace: true });
  }

  useEffect(() => {
    if (!ready || (favorites && !customer)) return;
    let live = true;
    setLoading(true);
    setError('');
    const query = new URLSearchParams({ sort: mode });
    if (keyword) query.set('keyword', keyword);
    if (category) query.set('category', category);
    api.get('/shops?' + query).then((res) => {
      if (!live) return;
      setShops(res.shops || []);
      setCategories([...new Set(res.categories || [])]);
    }).catch((err) => {
      if (live) setError(err.message);
    }).finally(() => {
      if (live) setLoading(false);
    });
    return () => { live = false; };
  }, [ready, customer, mode, favorites, keyword, category, retry]);

  // 列表接口按排序返回推荐理由，没有逐店收藏标志。仅额外读取一次收藏集合，不逐店记录浏览。
  useEffect(() => {
    if (!customer || favorites) return;
    let live = true;
    setSavingReady(false);
    api.get('/shops?sort=favorites').then((res) => {
      if (live) {
        setSaved((res.shops || []).map((shop) => shop.id));
        setSavingReady(true);
      }
    }).catch(() => { if (live) toast('收藏状态暂时不可用，请进入店铺查看'); });
    return () => { live = false; };
  }, [customer, favorites, retry, toast]);

  const toggle = async (shop, selected) => {
    if (!customer) {
      if (user) return toast('请使用食客账号收藏店铺');
      nav('/login', { state: { returnTo: '/shops/' + shop.id } });
      return;
    }
    setPending((list) => [...list, shop.id]);
    try {
      const { favorite } = await api.post('/shops/' + shop.id + '/interest', { favorite: !selected });
      setSaved((ids) => favorite ? [...ids, shop.id] : ids.filter((id) => id !== shop.id));
      if (!favorite && favorites) setShops((list) => list.filter((s) => s.id !== shop.id));
      toast(favorite ? '已添加到我的收藏' : '已取消收藏', 'ok');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setPending((list) => list.filter((id) => id !== shop.id));
    }
  };

  if (ready && favorites && !customer) {
    return <Navigate to="/login" state={{ returnTo: '/?view=saved' }} replace />;
  }
  const displaying = [...shops];
  if (sort === 'rating') displaying.sort((a, b) => b.ratingAvg - a.ratingAvg || b.ratingCount - a.ratingCount);
  if (sort === 'count') displaying.sort((a, b) => b.ratingCount - a.ratingCount);
  const filtering = keyword || category;
  const title = favorites ? '我的收藏' : keyword ? '“' + keyword + '” 的搜索结果' : category || '附近好店';

  return (
    <>
      <UserTop active={favorites ? 'saved' : 'home'} />
      <main className="market">
        {!favorites && (
          <>
            <Hero categories={categories} query={keyword} search={(q) => filter({ q })}
              choose={(cat) => filter({ category: cat, q: '' })} />
            <Categories list={categories} value={category} onChange={(cat) => filter({ category: cat })} />
          </>
        )}
        <div className="market-bar">
          <div>
            <h2>{title}</h2>
            {!loading && !error && <span>{shops.length} 家</span>}
            {filtering && <button className="fl-link-btn" onClick={() => filter({ q: '', category: '' })}>
              清除筛选 <Icon name="x" size={14} />
            </button>}
          </div>
          {favorites ? (
            <Link className="fl-btn fl-btn-ghost fl-btn-sm" to="/">继续逛逛<Icon name="arrow" size={15} /></Link>
          ) : (
            <nav className="market-sort" aria-label="商家排序">
              {SORTS.map(([key, label]) => (
                <button type="button" key={key} aria-pressed={sort === key}
                  onClick={() => filter({ sort: key === 'personal' ? '' : key })}>{label}</button>
              ))}
            </nav>
          )}
        </div>

        {loading ? (
          <section className="eatery-list" aria-label="正在加载店铺" aria-busy="true">
            {Array.from({ length: 6 }, (_, i) => <div className="market-skeleton" key={i} />)}
          </section>
        ) : error ? (
          <Blank icon="alert" title="店铺加载失败" text={error}>
            <button className="fl-btn fl-btn-primary" onClick={() => setRetry((n) => n + 1)}>重新加载</button>
          </Blank>
        ) : !shops.length ? (
          <Blank icon={favorites ? 'heart' : 'store'}
            title={filtering ? '没找到匹配的店铺' : favorites ? '还没有收藏店铺' : '暂时没有营业的店铺'}
            text={filtering ? '换个关键词，或试试其他美食品类。' : favorites ? '点亮店铺旁的小心心，把爱吃的收藏在这里。' : '已认证的门店会出现在这里。'}>
            {filtering || favorites ? (
              <button className="fl-btn fl-btn-primary" onClick={() => setParams({})}>去发现好店</button>
            ) : <a className="fl-btn fl-btn-primary" href="/fanlaile-merchant/apply">我要开店</a>}
          </Blank>
        ) : (
          <section className="eatery-list" aria-label={title}>
            {displaying.map((shop, index) => {
              const selected = favorites || saved.includes(shop.id);
              return (
                <ShopCard key={shop.id} shop={shop} index={index} from={'/' + location.search} selected={selected}
                  pending={pending.includes(shop.id) || (!favorites && customer && !savingReady)}
                  onToggle={() => toggle(shop, selected)} />
              );
            })}
          </section>
        )}
        <footer className="fl-footer">
          <span>饭来了 · 美食外卖</span>
          {!user && <Link to="/register">食客注册</Link>}
          <a href="/fanlaile-merchant/apply">饭店入驻</a>
          <a href="/fanlaile-rider/apply">成为骑手</a>
        </footer>
      </main>
    </>
  );
}
