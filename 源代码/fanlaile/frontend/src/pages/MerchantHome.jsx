import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, uploadFile } from '../api';
import { homeFor, useAuth } from '../auth';
import { Icon } from '../icons';
import { AppTop, EndLanding, useToast } from '../ui';
import Desk, { useDeskTab } from '../design/Desk';
import Insights from '../design/Insights';
import { useAsk } from '../design/ActionDialog';
import { FoodPhoto } from '../design/controls';
import MerchantOrders from './MerchantOrders';
import { centsToYuan, fmtMoney, yuanToCents } from '../utils';

const SHOP_CATEGORIES = ['中式快餐', '盖浇饭', '面食粉面', '炸鸡汉堡', '饮品甜品', '烧烤夜宵', '轻食沙拉'];
const DISH_STATUS = { on: '已上架', off: '已下架' };
const PROMO_TYPES = [
  ['full_reduce', '满减'],
  ['discount', '折扣'],
  ['new_customer', '新客立减'],
];

/* ================================================================ 菜品表单 */
function DishForm({ dish, categories, onSaved, onCancel, toast }) {
  const isNew = !dish.id;
  const [form, setForm] = useState({
    name: dish.name || '',
    categoryId: dish.categoryId || '',
    priceYuan: dish.priceCents ? centsToYuan(dish.priceCents) : '',
    originYuan: dish.originPriceCents ? centsToYuan(dish.originPriceCents) : '',
    stock: dish.stock === undefined ? 99 : dish.stock,
    description: dish.description || '',
    imageUrl: dish.imageUrl || '',
    status: dish.status || 'on',
  });
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const onFile = async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    setUploading(true);
    try {
      const url = await uploadFile(file);
      setForm((f) => ({ ...f, imageUrl: url }));
      toast('菜品图片已上传', 'ok');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setUploading(false);
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    if (saving || uploading) return;
    if (!form.name.trim()) return toast('请输入菜品名称', 'error');
    const priceCents = yuanToCents(form.priceYuan);
    if (priceCents <= 0) return toast('请输入正确的售价（大于 0）', 'error');
    const payload = {
      name: form.name.trim(),
      categoryId: form.categoryId || null,
      priceCents,
      originPriceCents: form.originYuan ? yuanToCents(form.originYuan) : 0,
      stock: Number(form.stock),
      description: form.description.trim(),
      imageUrl: form.imageUrl,
      status: form.status,
    };
    if (!Number.isInteger(payload.stock) || payload.stock < 0) return toast('库存需为非负整数', 'error');
    setSaving(true);
    try {
      if (isNew) await api.post('/merchant/dishes', payload);
      else await api.put('/merchant/dishes/' + dish.id, payload);
      toast(isNew ? '菜品已添加' : '菜品已保存', 'ok');
      onSaved();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="fl-panel fl-panel-sub" onSubmit={submit}>
      <h3 className="fl-panel-title">{isNew ? '新增菜品' : '编辑菜品'}</h3>
      <label className="fl-field">
        <span className="fl-label">菜品名称</span>
        <input className="fl-input" maxLength={64} value={form.name} onChange={set('name')} placeholder="如：招牌牛肉饭" />
      </label>
      <div className="fl-grid2">
        <label className="fl-field">
          <span className="fl-label">所属分类</span>
          <select className="fl-input" value={form.categoryId} onChange={set('categoryId')}>
            <option value="">未分类</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="fl-field">
          <span className="fl-label">状态</span>
          <select className="fl-input" value={form.status} onChange={set('status')}>
            <option value="on">上架</option>
            <option value="off">下架</option>
          </select>
        </label>
        <label className="fl-field">
          <span className="fl-label">售价（元）</span>
          <input className="fl-input" type="number" min="0.01" step="0.01" value={form.priceYuan} onChange={set('priceYuan')} placeholder="如 18.00" />
        </label>
        <label className="fl-field">
          <span className="fl-label">划线价（元，选填）</span>
          <input className="fl-input" type="number" min="0" step="0.01" value={form.originYuan} onChange={set('originYuan')} placeholder="不填则不显示" />
        </label>
        <label className="fl-field">
          <span className="fl-label">库存</span>
          <input className="fl-input" type="number" min="0" step="1" value={form.stock} onChange={set('stock')} />
        </label>
        <label className="fl-field">
          <span className="fl-label">菜品图片</span>
          <input type="file" accept="image/*" onChange={onFile} disabled={!!uploading || saving} />
        </label>
      </div>
      {form.imageUrl ? (
        <div className="fl-img-preview">
          <img src={form.imageUrl} alt="菜品图预览" />
          <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => setForm((f) => ({ ...f, imageUrl: '' }))}>
            移除图片
          </button>
        </div>
      ) : null}
      <label className="fl-field">
        <span className="fl-label">描述（选填）</span>
        <textarea className="fl-input fl-textarea" rows={2} maxLength={255} value={form.description} onChange={set('description')} placeholder="口味、份量、配菜说明等" />
      </label>
      <div className="fl-actions">
        <button type="submit" className="fl-btn fl-btn-primary" disabled={saving || !!uploading}>
          {saving ? '保存中…' : '保存菜品'}
        </button>
        <button type="button" className="fl-btn fl-btn-ghost" onClick={onCancel}>
          取消
        </button>
      </div>
    </form>
  );
}

/* ================================================================ 菜品管理 */
function DishesPanel({ toast }) {
  const ask = useAsk();
  const [categories, setCategories] = useState([]);
  const [dishes, setDishes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState({ category: '', status: '', keyword: '' });
  const [keyword, setKeyword] = useState('');
  const [editing, setEditing] = useState(null);
  const [tick, setTick] = useState(0);

  const reload = () => setTick((t) => t + 1);

  const loadCategories = useCallback(async () => {
    try {
      const res = await api.get('/merchant/categories');
      setCategories(res.categories || []);
    } catch (e) {
      toast(e.message, 'error');
    }
  }, [toast]);

  useEffect(() => {
    loadCategories();
  }, [loadCategories]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const params = new URLSearchParams();
    if (filter.category) params.set('category', filter.category);
    if (filter.status) params.set('status', filter.status);
    if (filter.keyword) params.set('keyword', filter.keyword);
    api
      .get('/merchant/dishes?' + params.toString())
      .then((res) => {
        if (alive) setDishes(res.dishes || []);
      })
      .catch((e) => toast(e.message, 'error'))
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [filter, tick, toast]);

  const toggleStatus = async (dish) => {
    const next = dish.status === 'on' ? 'off' : 'on';
    try {
      await api.post('/merchant/dishes/' + dish.id + '/status', { status: next });
      toast(next === 'on' ? '已上架' : '已下架', 'ok');
      reload();
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  const toggleSoldOut = async (dish) => {
    try {
      await api.post('/merchant/dishes/' + dish.id + '/stock', { soldOut: !dish.soldOut });
      toast(dish.soldOut ? '已恢复售卖' : '已标记售罄', 'ok');
      reload();
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  const remove = async (dish) => {
    if (!await ask({ title: '删除菜品？', description: '「' + dish.name + '」删除后不可恢复。', confirm: '删除菜品', danger: true })) return;
    try {
      await api.post('/merchant/dishes/' + dish.id + '/delete');
      toast('菜品已删除', 'ok');
      reload();
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  return (
    <section className="fl-panel inventory">
      <div className="fl-panel-head">
        <h2 className="fl-panel-title">菜品管理</h2>
        <strong>菜品列表 <small>{loading ? '读取中' : dishes.length + ' 道'}</small></strong>
        <button type="button" className="fl-btn fl-btn-primary fl-btn-sm" onClick={() => setEditing({})}>
          <Icon name="plus" size={16} />新增菜品
        </button>
      </div>

      {editing !== null ? (
        <DishForm
          dish={editing}
          categories={categories}
          toast={toast}
          onSaved={() => {
            setEditing(null);
            reload();
            loadCategories();
          }}
          onCancel={() => setEditing(null)}
        />
      ) : null}

      <div className="fl-toolbar">
        <select className="fl-input" value={filter.category} onChange={(e) => setFilter((f) => ({ ...f, category: e.target.value }))}>
          <option value="">全部分类</option>
          <option value="none">未分类</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select className="fl-input" value={filter.status} onChange={(e) => setFilter((f) => ({ ...f, status: e.target.value }))}>
          <option value="">全部状态</option>
          <option value="on">已上架</option>
          <option value="off">已下架</option>
        </select>
        <input className="fl-input" aria-label="搜索菜品名" onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) setFilter((f) => ({ ...f, keyword: keyword.trim() }));
        }} placeholder="搜索菜品名" value={keyword} onChange={(e) => setKeyword(e.target.value)} />
        <button type="button" className="fl-btn fl-btn-primary fl-btn-sm" onClick={() => setFilter((f) => ({ ...f, keyword: keyword.trim() }))}>
          搜索
        </button>
      </div>

      {loading ? (
        <p className="fl-muted">加载中…</p>
      ) : !dishes.length ? (
        <p className="fl-muted">{filter.keyword || filter.category || filter.status ? '没有匹配的菜品，请调整筛选条件。' : '还没有菜品，点击“新增菜品”开始上架吧。'}</p>
      ) : (
        <div className="fl-dish-grid">
          {dishes.map((dish) => (
            <div key={dish.id} className="fl-dish-card">
              <FoodPhoto className="fl-dish-img" src={dish.imageUrl} />
              <div className="fl-dish-body">
                <div className="fl-list-head">
                  <b>{dish.name}</b>
                  <span className={'fl-tag fl-tag-' + (dish.status === 'on' ? 'approved' : 'muted')}>{DISH_STATUS[dish.status]}</span>
                </div>
                <p className="fl-meta">{dish.categoryName || '未分类'}</p>
                <p className="fl-price">
                  {fmtMoney(dish.priceCents)}
                  {dish.originPriceCents > dish.priceCents ? <s>{fmtMoney(dish.originPriceCents)}</s> : null}
                </p>
                <p className="fl-meta">
                  库存 {dish.stock} · 已售 {dish.sales}
                  {dish.soldOut ? ' · 已标售罄' : ''}
                </p>
                <div className="fl-actions">
                  <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => setEditing(dish)}>
                    编辑
                  </button>
                  <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => toggleStatus(dish)}>
                    {dish.status === 'on' ? '下架' : '上架'}
                  </button>
                  <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => toggleSoldOut(dish)}>
                    {dish.soldOut ? '恢复售卖' : '售罄'}
                  </button>
                  <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm fl-danger" onClick={() => remove(dish)}>
                    删除
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/* ================================================================ 分类管理 */
function CategoriesPanel({ toast }) {
  const ask = useAsk();
  const [list, setList] = useState([]);
  const [name, setName] = useState('');
  const [sortOrder, setSortOrder] = useState('0');
  const [tick, setTick] = useState(0);

  const load = useCallback(() => {
    setTick((t) => t + 1);
  }, []);

  useEffect(() => {
    let alive = true;
    api
      .get('/merchant/categories')
      .then((res) => {
        if (alive) setList(res.categories || []);
      })
      .catch((e) => toast(e.message, 'error'));
    return () => {
      alive = false;
    };
  }, [tick, toast]);

  const add = async (e) => {
    e.preventDefault();
    if (!name.trim()) return toast('请输入分类名称', 'error');
    try {
      await api.post('/merchant/categories', { name: name.trim(), sortOrder: Number(sortOrder) || 0 });
      toast('分类已添加', 'ok');
      setName('');
      load();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const rename = async (cat) => {
    const answer = await ask({ title: '修改分类名称', label: '分类名称', initial: cat.name, maxLength: 32, confirm: '保存' });
    if (!answer) return;
    const next = answer.value;
    if (!next.trim()) return toast('名称不能为空', 'error');
    try {
      await api.put('/merchant/categories/' + cat.id, { name: next.trim() });
      toast('已修改', 'ok');
      load();
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  const remove = async (cat) => {
    if (!await ask({ title: '删除分类？', description: '「' + cat.name + '」下的菜品会变为未分类。', confirm: '删除分类', danger: true })) return;
    try {
      await api.post('/merchant/categories/' + cat.id + '/delete');
      toast('分类已删除', 'ok');
      load();
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  return (
    <section className="fl-panel">
      <h2 className="fl-panel-title">分类管理</h2>
      <form className="fl-toolbar" onSubmit={add}>
        <input className="fl-input" maxLength={32} value={name} onChange={(e) => setName(e.target.value)} placeholder="新分类名称，如：招牌套餐" />
        <input className="fl-input fl-input-num" type="number" value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} title="排序，数字小的在前" />
        <button type="submit" className="fl-btn fl-btn-primary fl-btn-sm">
          + 添加分类
        </button>
      </form>
      {!list.length ? (
        <p className="fl-muted">暂无分类，先添加分类再把菜品归类。</p>
      ) : (
        <div className="fl-table-wrap">
          <table className="fl-table">
            <thead>
              <tr>
                <th>排序</th>
                <th>分类名称</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {list.map((cat) => (
                <tr key={cat.id}>
                  <td>{cat.sortOrder}</td>
                  <td>{cat.name}</td>
                  <td>
                    <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => rename(cat)}>
                      改名
                    </button>{' '}
                    <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm fl-danger" onClick={() => remove(cat)}>
                      删除
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/* ================================================================ 优惠活动 */
function PromoForm({ onSaved, onCancel, toast }) {
  const [form, setForm] = useState({
    title: '',
    promoType: 'full_reduce',
    thresholdYuan: '30',
    reduceYuan: '5',
    discount: '8.5',
  });
  const [saving, setSaving] = useState(false);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!form.title.trim()) return toast('请输入活动名称', 'error');
    const payload = { title: form.title.trim(), promoType: form.promoType, status: 'on' };
    if (form.promoType === 'full_reduce') {
      payload.thresholdCents = yuanToCents(form.thresholdYuan);
      payload.reduceCents = yuanToCents(form.reduceYuan);
    } else if (form.promoType === 'discount') {
      payload.thresholdCents = yuanToCents(form.thresholdYuan || 0);
      payload.discount = Number(form.discount);
    } else {
      payload.reduceCents = yuanToCents(form.reduceYuan);
    }
    setSaving(true);
    try {
      await api.post('/merchant/promotions', payload);
      toast('优惠活动已创建', 'ok');
      onSaved();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="fl-panel fl-panel-sub" onSubmit={submit}>
      <h3 className="fl-panel-title">新建优惠活动</h3>
      <div className="fl-grid2">
        <label className="fl-field">
          <span className="fl-label">活动名称</span>
          <input className="fl-input" maxLength={64} value={form.title} onChange={set('title')} placeholder="如：满30减5" />
        </label>
        <label className="fl-field">
          <span className="fl-label">优惠类型</span>
          <select className="fl-input" value={form.promoType} onChange={set('promoType')}>
            {PROMO_TYPES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {form.promoType !== 'new_customer' ? (
          <label className="fl-field">
            <span className="fl-label">{form.promoType === 'discount' ? '门槛（元，选填）' : '门槛（元）'}</span>
            <input className="fl-input" type="number" min="0" step="0.01" value={form.thresholdYuan} onChange={set('thresholdYuan')} />
          </label>
        ) : null}
        {form.promoType === 'discount' ? (
          <label className="fl-field">
            <span className="fl-label">折扣（如 8.5 表示 8.5 折）</span>
            <input className="fl-input" type="number" min="0.1" max="9.9" step="0.1" value={form.discount} onChange={set('discount')} />
          </label>
        ) : (
          <label className="fl-field">
            <span className="fl-label">{form.promoType === 'full_reduce' ? '立减金额（元）' : '新客立减（元）'}</span>
            <input className="fl-input" type="number" min="0.01" step="0.01" value={form.reduceYuan} onChange={set('reduceYuan')} />
          </label>
        )}
      </div>
      <p className="fl-hint">同一类型只允许一个进行中的活动；优惠将在下单结算时自动计算（阶段 3 生效）。</p>
      <div className="fl-actions">
        <button type="submit" className="fl-btn fl-btn-primary" disabled={saving}>
          {saving ? '保存中…' : '创建活动'}
        </button>
        <button type="button" className="fl-btn fl-btn-ghost" onClick={onCancel}>
          取消
        </button>
      </div>
    </form>
  );
}

function PromosPanel({ toast }) {
  const ask = useAsk();
  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api
      .get('/merchant/promotions')
      .then((res) => {
        if (alive) setList(res.promotions || []);
      })
      .catch((e) => toast(e.message, 'error'))
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [tick, toast]);

  const toggle = async (promo) => {
    const next = promo.status === 'on' ? 'off' : 'on';
    try {
      await api.post('/merchant/promotions/' + promo.id + '/status', { status: next });
      toast(next === 'on' ? '活动已启用' : '活动已停用', 'ok');
      setTick((t) => t + 1);
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  const remove = async (promo) => {
    if (!await ask({ title: '删除活动？', description: promo.title, confirm: '删除活动', danger: true })) return;
    try {
      await api.post('/merchant/promotions/' + promo.id + '/delete');
      toast('活动已删除', 'ok');
      setTick((t) => t + 1);
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  return (
    <section className="fl-panel">
      <div className="fl-panel-head">
        <h2 className="fl-panel-title">优惠活动</h2>
        <button type="button" className="fl-btn fl-btn-primary fl-btn-sm" onClick={() => setCreating(true)}>
          + 新建活动
        </button>
      </div>
      {creating ? (
        <PromoForm
          toast={toast}
          onSaved={() => {
            setCreating(false);
            setTick((t) => t + 1);
          }}
          onCancel={() => setCreating(false)}
        />
      ) : null}
      {loading ? (
        <p className="fl-muted">加载中…</p>
      ) : !list.length ? (
        <p className="fl-muted">还没有优惠活动。</p>
      ) : (
        list.map((promo) => (
          <div key={promo.id} className="fl-list-card">
            <div className="fl-list-head">
              <b>
                {promo.title} · {promo.promoTypeText}
              </b>
              <span className={'fl-tag fl-tag-' + (promo.status === 'on' ? 'approved' : 'muted')}>{promo.statusText}</span>
            </div>
            <p className="fl-meta">规则：{promo.summary}</p>
            <div className="fl-actions">
              <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => toggle(promo)}>
                {promo.status === 'on' ? '停用' : '启用'}
              </button>
              <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm fl-danger" onClick={() => remove(promo)}>
                删除
              </button>
            </div>
          </div>
        ))
      )}
    </section>
  );
}

/* ================================================================ 门店信息 */
function InfoPanel({ restaurant, toast }) {
  const [form, setForm] = useState({
    name: restaurant.name,
    category: restaurant.category,
    address: restaurant.address,
    phone: restaurant.phone,
    businessHours: restaurant.businessHours || '',
    description: restaurant.description || '',
    logoUrl: restaurant.logoUrl || '',
    coverUrl: restaurant.coverUrl || '',
  });
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState('');
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const upload = async (key, e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    setUploading(key);
    try {
      const url = await uploadFile(file);
      setForm((f) => ({ ...f, [key]: url }));
      toast('图片已上传', 'ok');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setUploading('');
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    if (saving || uploading) return;
    if (!form.name.trim() || !form.address.trim() || !form.phone.trim()) return toast('名称、地址、电话不能为空', 'error');
    setSaving(true);
    try {
      await api.post('/merchant/profile/update', {
        name: form.name.trim(),
        category: form.category,
        address: form.address.trim(),
        phone: form.phone.trim(),
        businessHours: form.businessHours.trim(),
        description: form.description.trim(),
        logoUrl: form.logoUrl,
        coverUrl: form.coverUrl,
      });
      toast('门店信息已保存', 'ok');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="fl-panel">
      <h2 className="fl-panel-title">门店信息</h2>
      <form className="fl-form fl-form-narrow" onSubmit={submit}>
        <label className="fl-field">
          <span className="fl-label">饭店名称</span>
          <input className="fl-input" maxLength={64} value={form.name} onChange={set('name')} />
        </label>
        <label className="fl-field">
          <span className="fl-label">经营品类</span>
          <select className="fl-input" value={form.category} onChange={set('category')}>
            {SHOP_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label className="fl-field">
          <span className="fl-label">门店地址</span>
          <input className="fl-input" maxLength={200} value={form.address} onChange={set('address')} />
        </label>
        <label className="fl-field">
          <span className="fl-label">门店电话</span>
          <input className="fl-input" maxLength={20} value={form.phone} onChange={set('phone')} />
        </label>
        <label className="fl-field">
          <span className="fl-label">营业时间</span>
          <input className="fl-input" maxLength={64} value={form.businessHours} onChange={set('businessHours')} />
        </label>
        <label className="fl-field">
          <span className="fl-label">门店简介</span>
          <textarea className="fl-input fl-textarea" rows={3} maxLength={255} value={form.description} onChange={set('description')} />
        </label>
        <label className="fl-field">
          <span className="fl-label">Logo 上传</span>
          <input type="file" accept="image/*" onChange={(e) => upload('logoUrl', e)} disabled={!!uploading || saving} />
        </label>
        {form.logoUrl ? (
          <div className="fl-img-preview">
            <img src={form.logoUrl} alt="Logo" />
            <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => setForm((f) => ({ ...f, logoUrl: '' }))}>
              移除
            </button>
          </div>
        ) : null}
        <button type="submit" className="fl-btn fl-btn-primary" disabled={saving || !!uploading}>
          {saving ? '保存中…' : '保存门店信息'}
        </button>
      </form>
    </section>
  );
}

/* ================================================================ 订单管理 */
/* ================================================================ 评价分析（AI） */
function ReviewsPanel({ toast }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const [replyId, setReplyId] = useState(0);
  const [replyText, setReplyText] = useState('');
  const [replyBusy, setReplyBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api
      .get('/merchant/reviews')
      .then((res) => {
        if (alive) setData(res);
      })
      .catch((e) => toast(e.message, 'error'))
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [tick, toast]);

  const startReply = (review) => {
    setReplyId(review.id);
    setReplyText(review.merchantReply || '');
  };

  const saveReply = async (review) => {
    if (replyBusy) return;
    setReplyBusy(true);
    try {
      const res = await api.post('/merchant/reviews/' + review.id + '/reply', { reply: replyText.trim() });
      setData((prev) =>
        prev
          ? { ...prev, reviews: prev.reviews.map((item) => (item.id === review.id ? res.review : item)) }
          : prev,
      );
      setReplyId(0);
      setReplyText('');
      toast(replyText.trim() ? '回复已发布' : '回复已清除', 'ok');
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setReplyBusy(false);
    }
  };

  if (loading || !data) {
    return (
      <section className="fl-panel">
        <p className="fl-muted">加载中…</p>
      </section>
    );
  }
  const rep = data.reputation || {};
  const list = data.reviews || [];
  const positiveCount = rep.positiveCount != null ? rep.positiveCount : rep.reviewCount - rep.negativeCount - rep.neutralCount;

  return (
    <section className="fl-panel">
      <div className="fl-panel-head">
        <h2 className="fl-panel-title">评价分析（AI 情感挖掘）</h2>
        <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => setTick((t) => t + 1)}>
          <Icon name="refresh" size={15} /> 刷新
        </button>
      </div>
      {!rep.reviewCount ? (
        <p className="fl-muted">还没有食客评价，收到评价后这里会自动生成口碑摘要与改进建议。</p>
      ) : (
        <>
          <div className="fl-card" style={{ boxShadow: 'none', marginTop: 0, border: '1px solid var(--fl-line)' }}>
            <div className="fl-list-head">
              <b>{rep.summary}</b>
              <span className="fl-tag fl-tag-approved">好评率 {rep.positiveRate}%</span>
            </div>
            <p className="fl-meta">
              商家均分 {rep.avgDishRating} · 骑手均分 {rep.avgRiderRating || '—'} · 好评 {positiveCount} / 中评{' '}
              {rep.neutralCount} / 差评 {rep.negativeCount}
            </p>
            {rep.distribution && rep.distribution.length ? (
              <div className="fl-rev-dist" style={{ margin: '10px 0' }}>
                {rep.distribution.map((row) => (
                  <div key={row.stars} className="fl-rev-dist-row">
                    <span>{row.stars} 星</span>
                    <div className="fl-rev-dist-bar">
                      <i style={{ width: `${row.percent}%` }} />
                    </div>
                    <em>
                      {row.percent}%（{row.count}）
                    </em>
                  </div>
                ))}
              </div>
            ) : null}
            <div className="fl-aspect-list">
              {(rep.aspects || []).map((a) => (
                <span
                  key={a.name}
                  className={'fl-aspect ' + (a.score > 0.15 ? 'is-good' : a.score < -0.15 ? 'is-bad' : '')}
                >
                  {a.name} · {a.labelText}（好评{a.positive} / 差评{a.negative}）
                </span>
              ))}
            </div>
            {rep.keywords && rep.keywords.positive && rep.keywords.positive.length ? (
              <p className="fl-meta">好评关键词：{rep.keywords.positive.join('、')}</p>
            ) : null}
            {rep.keywords && rep.keywords.negative && rep.keywords.negative.length ? (
              <p className="fl-meta">差评关键词：{rep.keywords.negative.join('、')}</p>
            ) : null}
            {rep.improvement ? <p className="fl-meta fl-danger">改进建议：{rep.improvement}</p> : null}
          </div>
          {list.map((review) => (
            <div key={review.id} className="fl-list-card">
              <div className="fl-list-head">
                <b>
                  {review.userName}
                  {review.anonymous ? <span className="fl-tag fl-tag-muted" style={{ marginLeft: 6 }}>匿名</span> : null}
                </b>
                <span
                  className={
                    'fl-tag ' +
                    (review.sentiment === 'positive'
                      ? 'fl-tag-approved'
                      : review.sentiment === 'negative'
                        ? 'fl-tag-rejected'
                        : 'fl-tag-muted')
                  }
                >
                  {review.sentimentText}
                </span>
              </div>
              <p className="fl-meta">
                商家 {review.restaurantRating} 星
                {review.riderRating ? ` · 骑手 ${review.riderRating} 星` : ''} · {review.createdAt}
              </p>
              {review.dishes && review.dishes.length ? (
                <p className="fl-meta">消费：{review.dishes.join('、')}</p>
              ) : null}
              {review.content ? <p className="fl-meta">「{review.content}」</p> : null}
              {review.images && review.images.length ? (
                <div className="fl-rev-imgs">
                  {review.images.map((url, idx) => (
                    <a
                      key={url + idx}
                      className="fl-rev-img"
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      aria-label="查看评价图片"
                    >
                      <img src={url} alt={`评价图片${idx + 1}`} loading="lazy" />
                    </a>
                  ))}
                </div>
              ) : null}
              {review.aspects && review.aspects.length ? (
                <p className="fl-meta">
                  方面命中：
                  {review.aspects
                    .map((a) => `${a.name}(${a.label === 'positive' ? '好' : a.label === 'negative' ? '差' : '中'})`)
                    .join('、')}
                </p>
              ) : null}
              {review.keywords && review.keywords.negative && review.keywords.negative.length ? (
                <p className="fl-meta fl-danger">差评词：{review.keywords.negative.join('、')}</p>
              ) : null}
              {review.keywords && review.keywords.positive && review.keywords.positive.length ? (
                <p className="fl-meta">好评词：{review.keywords.positive.join('、')}</p>
              ) : null}

              {review.merchantReply && replyId !== review.id ? (
                <div className="fl-rev-reply">
                  <b>商家回复</b>
                  <p>{review.merchantReply}</p>
                  {review.repliedAt ? <em>{review.repliedAt.slice(0, 16)}</em> : null}
                </div>
              ) : null}

              {replyId === review.id ? (
                <div className="fl-reply-editor">
                  <textarea
                    className="fl-input fl-textarea"
                    rows={3}
                    maxLength={300}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="回复食客的评价，例如：感谢你的反馈，我们会继续改进～"
                  />
                  <div className="fl-actions" style={{ marginTop: 8 }}>
                    <button
                      type="button"
                      className="fl-btn fl-btn-primary fl-btn-sm"
                      disabled={replyBusy}
                      onClick={() => saveReply(review)}
                    >
                      {replyBusy ? '保存中…' : '发布回复'}
                    </button>
                    <button
                      type="button"
                      className="fl-btn fl-btn-ghost fl-btn-sm"
                      onClick={() => {
                        setReplyId(0);
                        setReplyText('');
                      }}
                    >
                      取消
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="fl-btn fl-btn-ghost fl-btn-sm"
                  style={{ marginTop: 10 }}
                  onClick={() => startReply(review)}
                >
                  <Icon name="message" size={14} /> {review.merchantReply ? '修改回复' : '回复评价'}
                </button>
              )}
            </div>
          ))}
        </>
      )}
    </section>
  );
}

/* ================================================================ 经营统计 */
/* ================================================================ 智能备货（AI 销量预测） */
const TREND_TEXT = { up: '销量上升', down: '销量下降', flat: '销量平稳' };

function ForecastPanel({ toast }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api
      .get('/merchant/forecast')
      .then((res) => {
        if (alive) setData(res.forecast || null);
      })
      .catch((e) => toast(e.message, 'error'))
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [tick, toast]);

  if (loading && !data) {
    return (
      <section className="fl-panel">
        <p className="fl-muted">加载中…</p>
      </section>
    );
  }
  const fc = data || {};
  const dishes = fc.dishes || [];
  const summary = fc.summary || {};

  return (
    <section className="fl-panel">
      <div className="fl-panel-head">
        <h2 className="fl-panel-title">智能备货（AI 销量预测）</h2>
        <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={() => setTick((t) => t + 1)}>
          刷新
        </button>
      </div>
      {fc.range ? (
        <p className="fl-meta">
          依据 {fc.range.from} 至 {fc.range.to} 的已结算销量预测未来 7 天，建议备货 = 预测销量 − 当前库存 + 10% 安全库存
        </p>
      ) : null}

      {!dishes.length ? (
        <p className="fl-muted">还没有在售菜品，上架菜品并产生订单后即可查看销量预测与备货建议。</p>
      ) : (
        <>
          <div className="fl-card fl-forecast-summary" style={{ marginTop: 8 }}>
            <b>{summary.text}</b>
          </div>
          <div className="fl-stat-grid">
            <div className="fl-stat-card is-accent">
              <span>未来 7 天预计销量</span>
              <b>{summary.totalPredicted7Days || 0} 份</b>
            </div>
            <div className="fl-stat-card">
              <span>建议备货合计</span>
              <b>{summary.totalSuggestedPrep || 0} 份</b>
            </div>
            <div className="fl-stat-card">
              <span>建议补货菜品</span>
              <b>{summary.restockCount || 0} 道</b>
            </div>
            <div className="fl-stat-card">
              <span>销量上升菜品</span>
              <b>{summary.risingCount || 0} 道</b>
            </div>
          </div>

          {dishes.map((dish) => {
            const hist = dish.history || [];
            const preds = dish.predictedDaily || [];
            const histMax = Math.max(1, ...hist.map((h) => h.qty));
            const predMax = Math.max(1, ...preds.map((p) => p.qty));
            return (
              <div key={dish.dishId} className="fl-list-card fl-fc-card">
                <div className="fl-list-head">
                  <b>{dish.name}</b>
                  <span
                    className={
                      'fl-tag ' +
                      (dish.trend === 'up'
                        ? 'fl-tag-approved'
                        : dish.trend === 'down'
                          ? 'fl-tag-rejected'
                          : 'fl-tag-muted')
                    }
                  >
                    {TREND_TEXT[dish.trend] || '平稳'} · {dish.trendText}
                  </span>
                </div>
                <p className="fl-meta">
                  现有库存 <b>{dish.stock}</b> 份 · 日均 {dish.avgDaily} 份 · 近 7 天 {dish.last7Days} 份 · 未来 7 天预测{' '}
                  <b>{dish.predicted7Days}</b> 份
                  {dish.peakQty > 0 ? ` · 峰值 ${dish.peakDate.slice(5)} 约 ${dish.peakQty} 份` : ''}
                </p>
                <div className="fl-fc-suggest">
                  <span>建议备货</span>
                  <b>{dish.suggestedPrep} 份</b>
                </div>
                <p className="fl-meta">{dish.reason}</p>

                <details className="ai-breakdown">
                  <summary>分餐段备货与预测回测</summary>
                  <p className="fl-meta">按下单时间划分，单位为份。早餐 0–10 时，午餐 10–15 时，晚餐 15–21 时，夜宵 21–24 时。</p>
                  <table>
                    <thead><tr>{['日期','早餐','午餐','晚餐','夜宵','合计'].map(x => <th key={x}>{x}</th>)}</tr></thead>
                    <tbody>{preds.map(p => <tr key={p.date}><th>{p.date.slice(5)}</th>
                      {p.slots?.map((n,i) => <td key={i}>{n}</td>)}<td>{p.qty}</td></tr>)}</tbody>
                  </table>
                  {dish.evaluation ? <>
                    <p className="fl-meta">最近七个完整日回测 · 误差越小越好。实际销量为零的日期不计入 MAPE。</p>
                    <table><thead><tr><th>方法</th><th>MAE（份）</th><th>MAPE</th></tr></thead>
                      <tbody>{[['星期加权',dish.evaluation.model],['七日均值',dish.evaluation.baseline]].map(([name,m]) =>
                        <tr key={name}><th>{name}</th><td>{m.mae}</td><td>{m.mape == null ? '—' : m.mape + '%'}</td></tr>)}</tbody>
                    </table>
                  </> : <p className="fl-meta">回测训练期暂无成交记录，暂不计算误差。</p>}
                </details>
                <div className="fl-fc-charts">
                  <div className="fl-fc-chart">
                    <span className="fl-fc-label">近 14 天销量</span>
                    <div className="fl-fc-bars">
                      {hist.map((h) => (
                        <div key={h.date} className="fl-fc-col" title={`${h.date}：${h.qty} 份`}>
                          <div
                            className={'fl-fc-bar' + (h.qty > 0 ? '' : ' is-zero')}
                            style={{ height: Math.max(h.qty > 0 ? 4 : 1, Math.round((h.qty / histMax) * 100)) + '%' }}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="fl-fc-chart">
                    <span className="fl-fc-label">未来 7 天预测</span>
                    <div className="fl-fc-bars fl-fc-bars-pred">
                      {preds.map((p) => (
                        <div key={p.date} className="fl-fc-col" title={`${p.date}：预计 ${p.qty} 份`}>
                          <em>{p.qty}</em>
                          <div
                            className={'fl-fc-bar is-pred' + (p.qty > 0 ? '' : ' is-zero')}
                            style={{ height: Math.max(p.qty > 0 ? 4 : 1, Math.round((p.qty / predMax) * 100)) + '%' }}
                          />
                          <span>{p.date.slice(5)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </>
      )}
    </section>
  );
}

/* ================================================================ 收款码设置 */
function PaymentPanel({ toast }) {
  const [form, setForm] = useState({ wechatQr: '', alipayQr: '' });
  const [platform, setPlatform] = useState({ wechat: false, alipay: false });
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/merchant/payment');
      const p = res.payment || {};
      setForm({ wechatQr: p.payWechatQr || '', alipayQr: p.payAlipayQr || '' });
      setPlatform({ wechat: !!p.platformWechatConfigured, alipay: !!p.platformAlipayConfigured });
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const upload = async (key, e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    setUploading(key);
    try {
      const url = await uploadFile(file);
      setForm((f) => ({ ...f, [key]: url }));
      toast('收款码已上传，请点击「保存收款码」生效', 'ok');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setUploading('');
    }
  };

  const save = async () => {
    if (saving || uploading) return;
    setSaving(true);
    try {
      const res = await api.post('/merchant/payment', {
        payWechatQr: form.wechatQr,
        payAlipayQr: form.alipayQr,
      });
      const p = res.payment || {};
      setForm({ wechatQr: p.payWechatQr || '', alipayQr: p.payAlipayQr || '' });
      toast('收款码已保存', 'ok');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const block = (key, label, fallbackConfigured) => (
    <div className="fl-payqr-block">
      <div className="fl-list-head">
        <b>{label}</b>
        <span className={'fl-tag ' + (form[key] ? 'fl-tag-approved' : 'fl-tag-muted')}>
          {form[key] ? '已设置本店收款码' : fallbackConfigured ? '未设置，使用平台收款码' : '未设置'}
        </span>
      </div>
      <input
        type="file"
        aria-label={'上传' + label}
        accept="image/*"
        onChange={(e) => upload(key, e)}
        disabled={!!uploading || saving}
      />
      {uploading === key ? <p className="fl-meta">上传中…</p> : null}
      {form[key] ? (
        <div className="fl-payqr-preview">
          <img src={form[key]} alt={label} />
          <button
            type="button"
            className="fl-btn fl-btn-ghost fl-btn-sm"
            disabled={!!uploading || saving}
          onClick={() => setForm((f) => ({ ...f, [key]: '' }))}
          >
            移除
          </button>
        </div>
      ) : (
        <p className="fl-meta">建议上传清晰的收款码截图（jpg / png，不超过 5MB），移除后保存即恢复使用平台收款码。</p>
      )}
    </div>
  );

  if (loading) {
    return (
      <section className="fl-panel">
        <p className="fl-muted">加载中…</p>
      </section>
    );
  }

  return (
    <section className="fl-panel payment-settings">
      <div className="fl-panel-head">
        <h2 className="fl-panel-title">收款码设置</h2>
        <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={load} disabled={saving || !!uploading}>
          <Icon name="refresh" size={15} />刷新
        </button>
      </div>
      <p className="fl-meta">
        食客下单选择「微信收款码 / 支付宝收款码」支付时，会优先展示本店收款码；未设置则回退使用平台收款码。上传或移除后需点击「保存收款码」生效。
      </p>
      <div className="fl-payqr-list">
        {block('wechatQr', '微信收款码', platform.wechat)}
        {block('alipayQr', '支付宝收款码', platform.alipay)}
      </div>
      <button type="button" className="fl-btn fl-btn-primary" onClick={save} disabled={saving || !!uploading}>
        {saving ? '保存中…' : '保存收款码'}
      </button>
    </section>
  );
}

/* ================================================================ 工作台外壳 */
const TABS = [
  ['orders', '订单管理', 'clipboard'],
  ['stats', '经营统计', 'chart'],
  ['forecast', '智能备货', 'package'],
  ['dishes', '菜品管理', 'utensils'],
  ['categories', '分类管理', 'layers'],
  ['promos', '优惠活动', 'ticket'],
  ['reviews', '评价分析', 'message'],
  ['payment', '收款码', 'qr'],
  ['info', '门店信息', 'store'],
];

const MENU_GROUPS = [
  { label: '经营中心', keys: ['orders', 'stats', 'forecast'] },
  { label: '商品与营销', keys: ['dishes', 'categories', 'promos', 'reviews'] },
  { label: '门店设置', keys: ['payment', 'info'] },
];

const MERCHANT_FEATURES = [
  { icon: 'clipboard', title: '订单管理', desc: '接单、备餐、出餐与订单状态跟进' },
  { icon: 'chart', title: '经营统计', desc: '销售额趋势、客单价与热销菜品排行' },
  { icon: 'package', title: '智能备货', desc: 'AI 预测未来 7 天销量并给出备货建议' },
  { icon: 'utensils', title: '菜品管理', desc: '菜品上下架、价格、库存与图片维护' },
  { icon: 'layers', title: '分类管理', desc: '维护菜单分类与展示顺序' },
  { icon: 'ticket', title: '优惠活动', desc: '满减、折扣、新客立减配置' },
  { icon: 'message', title: '评价分析', desc: 'AI 情感分析与口碑摘要' },
  { icon: 'qr', title: '收款码', desc: '上传本店微信 / 支付宝收款码' },
  { icon: 'store', title: '门店信息', desc: '门店名称、地址、营业时间与简介' },
];

export default function MerchantHome() {
  const nav = useNavigate();
  const toast = useToast();
  const { user, ready, restaurant, refresh, logout } = useAuth();
  const tab = useDeskTab(TABS);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const doLogout = async () => {
    await logout();
    nav('/login', { replace: true });
  };

  if (!ready) {
    return <div className="fl-loading">正在加载…</div>;
  }
  if (!user) {
    return <EndLanding endKey="merchant" features={MERCHANT_FEATURES} tabs={TABS} />;
  }
  if (user.role !== 'merchant') {
    window.location.replace(homeFor(user));
    return <div className="fl-loading">正在前往对应端…</div>;
  }

  if (!restaurant) {
    return (
      <div className="fl-page">
        <div className="fl-hero">
          <span className="fl-badge">饭店工作台</span>
          <h1>饭店入驻</h1>
          <p>{user.realName || user.nickname} · {user.phone}</p>
        </div>
        <section className="fl-card">
          <h2>尚未提交认证资料</h2>
          <p className="fl-muted">完成饭店认证后才能开店经营。</p>
          <a className="fl-btn fl-btn-primary fl-btn-block" style={{ marginTop: 12 }} href="/fanlaile-merchant/apply">
            去提交入驻申请
          </a>
        </section>
      </div>
    );
  }

  if (restaurant.status !== 'approved') {
    const tips = {
      pending: '资料已提交，平台管理员正在审核，请耐心等待。通过后即可管理菜品与接单。',
      rejected: '认证未通过，请根据驳回原因修改资料后联系平台重新审核。',
      disabled: '饭店当前已被平台停用，如有疑问请联系平台管理员。',
    };
    return (
      <div className="fl-page">
        <div className="fl-hero">
          <span className="fl-badge">饭店工作台</span>
          <h1>{restaurant.name}</h1>
          <p>{user.realName || user.nickname} · {user.phone}</p>
        </div>
        <section className="fl-card">
          <div className={'fl-status fl-status-' + restaurant.status}>
            <b>{restaurant.statusText}</b>
            <span>{tips[restaurant.status]}</span>
          </div>
          {restaurant.status === 'rejected' && restaurant.rejectReason ? (
            <p className="fl-muted fl-danger" style={{ marginTop: 8 }}>
              驳回原因：{restaurant.rejectReason}
            </p>
          ) : null}
          <div className="fl-actions" style={{ marginTop: 12 }}>
            <button type="button" className="fl-btn fl-btn-ghost" onClick={() => refresh()}>
              刷新审核状态
            </button>
            <button type="button" className="fl-btn fl-btn-ghost" onClick={doLogout}>
              退出登录
            </button>
          </div>
        </section>
      </div>
    );
  }


  return (
    <div className="fl-shell">
      <AppTop
        role="商户工作台"
        right={
          <>
            <span className="fl-shop-pill">
              <Icon name="store" size={16} />
              {restaurant.name}
            </span>
            <span className="fl-user-chip">
              <span className="fl-avatar">{(user.realName || user.nickname || '商').slice(0, 1)}</span>
              {user.nickname}
            </span>
            <button type="button" className="fl-btn fl-btn-ghost fl-btn-sm" onClick={doLogout}>
              <Icon name="exit" size={16} />退出
            </button>
          </>
        }
      />
      <Desk tabs={TABS} groups={MENU_GROUPS} tab={tab}
        primary={['orders', 'dishes', 'stats', 'reviews']}
        right={<span className="panel-identity"><Icon name="store" size={15} />{restaurant.name}</span>}>
            {tab === 'orders' ? <MerchantOrders toast={toast} /> : null}
            {tab === 'stats' ? <Insights role="merchant" /> : null}
            {tab === 'forecast' ? <ForecastPanel toast={toast} /> : null}
            {tab === 'dishes' ? <DishesPanel toast={toast} /> : null}
            {tab === 'categories' ? <CategoriesPanel toast={toast} /> : null}
            {tab === 'promos' ? <PromosPanel toast={toast} /> : null}
            {tab === 'reviews' ? <ReviewsPanel toast={toast} /> : null}
            {tab === 'payment' ? <PaymentPanel toast={toast} /> : null}
            {tab === 'info' ? <InfoPanel restaurant={restaurant} toast={toast} /> : null}
      </Desk>
    </div>
  );
}
