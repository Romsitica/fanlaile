import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, uploadFile } from '../api';
import { Icon } from '../icons';
import { UserTop, useToast } from '../ui';
import { fmtMoney } from '../utils';
import { useAsk } from '../design/ActionDialog';
import { FoodPhoto } from '../design/controls';

const STAR_TEXT = ['', '非常差', '差', '一般', '满意', '非常满意'];
const POSITIVE_TAGS = ['味道很好', '分量很足', '食材新鲜', '包装干净', '配送很快', '服务态度好', '性价比高'];
const NEUTRAL_TAGS = ['味道一般', '分量适中', '包装普通', '配送准时', '价格适中'];
const NEGATIVE_TAGS = ['味道一般', '分量偏少', '包装破损', '配送太慢', '价格偏贵', '与图片不符'];

const TAGS_BY_RATING = {
  5: POSITIVE_TAGS,
  4: POSITIVE_TAGS,
  3: NEUTRAL_TAGS,
  2: NEGATIVE_TAGS,
  1: NEGATIVE_TAGS,
};

function StarInput({ label, value, onChange, size = 32 }) {
  return (
    <div className="fl-rate-block">
      <div className="fl-rate-top">
        <span className="fl-rate-label">{label}</span>
        <b className={'fl-rate-text' + (value <= 2 ? ' is-bad' : value >= 4 ? ' is-good' : '')}>
          {STAR_TEXT[value] || '请评分'}
        </b>
      </div>
      <div className="fl-rate-stars" role="radiogroup" aria-label={label}
        onKeyDown={(event) => {
          const delta = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
          if (!delta) return;
          event.preventDefault();
          const next = Math.max(1, Math.min(5, (value || 1) + delta));
          onChange(next);
          event.currentTarget.querySelectorAll('button')[next - 1]?.focus();
        }}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            className={'fl-rate-star' + (n <= value ? ' is-on' : '')}
            style={{ width: size + 8, height: size + 8 }}
            onClick={() => onChange(n)}
            aria-label={`${n} 星`}
            aria-checked={n === value}
            tabIndex={n === (value || 1) ? 0 : -1}
            role="radio"
          >
            <Icon name="star" size={size} fill={n <= value ? 'currentColor' : 'none'} />
          </button>
        ))}
      </div>
    </div>
  );
}

export default function Review() {
  const { orderId } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const ask = useAsk();
  const [order, setOrder] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [restaurantRating, setRestaurantRating] = useState(5);
  const [riderRating, setRiderRating] = useState(5);
  const [content, setContent] = useState('');
  const [images, setImages] = useState([]);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef(null);
  const [selectedTags, setSelectedTags] = useState([]);
  const [anonymous, setAnonymous] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/orders/' + orderId);
      setOrder(res.order);
      const existing = (res.order && res.order.review) || res.review || null;
      if (existing) {
        setRestaurantRating(existing.restaurantRating || 5);
        setRiderRating(existing.riderRating || 5);
        setContent(existing.content || '');
        setImages(existing.images || []);
        setAnonymous(existing.anonymous !== false);
        setSelectedTags([]);
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    load();
  }, [load]);

  const quickTags = useMemo(() => TAGS_BY_RATING[restaurantRating] || NEUTRAL_TAGS, [restaurantRating]);
  const finalContent = useMemo(() => {
    const joined = selectedTags.join('，');
    const text = content.trim();
    return [joined, text].filter(Boolean).join('；').slice(0, 500);
  }, [selectedTags, content]);

  const toggleTag = (tag) => {
    setSelectedTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));
  };

  const pickImages = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    if (images.length + files.length > 9) {
      toast('最多上传 9 张评价图片', 'error');
      return;
    }
    setUploading(true);
    try {
      const uploaded = [];
      for (const file of files) {
        if (!file.type || !file.type.startsWith('image/')) {
          toast(`「${file.name}」不是图片文件，已跳过`, 'error');
          continue;
        }
        if (file.size > 5 * 1024 * 1024) {
          toast(`「${file.name}」超过 5MB，已跳过`, 'error');
          continue;
        }
        try {
          const url = await uploadFile(file);
          uploaded.push(url);
        } catch (err) {
          toast(`「${file.name}」上传失败：${err.message}`, 'error');
        }
      }
      if (uploaded.length) setImages((prev) => [...prev, ...uploaded].slice(0, 9));
    } finally {
      setUploading(false);
    }
  };

  const removeImage = (index) => {
    setImages((prev) => prev.filter((_, i) => i !== index));
  };

  const submit = async (e) => {
    e.preventDefault();
    if (saving || uploading) return;
    setSaving(true);
    try {
      await api.post('/orders/' + orderId + '/review', {
        restaurantRating,
        riderRating: order.riderId ? riderRating : undefined,
        content: finalContent,
        images,
        anonymous,
      });
      toast('评价已提交，感谢你的反馈', 'ok');
      nav('/orders');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const removeReview = async () => {
    if (!await ask({ title: '确认删除评价？', description: '删除后将重新计算店铺评分。', danger: true, confirm: '删除评价' })) return;
    try {
      await api.post('/orders/' + orderId + '/review/delete');
      toast('评价已删除', 'ok');
      nav('/orders');
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  if (loading) {
    return (
      <>
        <UserTop active="orders" />
        <div className="fl-page fl-page-narrow">
          <div className="fl-card fl-loading-card">
            <Icon name="clock" size={20} />
            <span>加载中…</span>
          </div>
        </div>
      </>
    );
  }

  if (error || !order) {
    return (
      <>
        <UserTop active="orders" />
        <div className="fl-page fl-page-narrow">
          <div className="fl-card fl-empty-v2">
            <h2>订单无法打开</h2>
            <p className="fl-muted">{error || '订单不存在'}</p>
            <Link className="fl-btn fl-btn-ghost fl-btn-block" style={{ marginTop: 12 }} to="/orders">
              查看我的订单
            </Link>
          </div>
        </div>
      </>
    );
  }

  const canReview = ['settled', 'reviewed'].includes(order.status);
  const existing = order.review;
  const dishes = (order.items || []).map((item) => item.dishName).filter(Boolean);

  return (
    <>
      <UserTop active="orders" />
      <div className="fl-page fl-page-narrow fl-review-page">
        <Link className="fl-back" to="/orders">
          <Icon name="arrowLeft" size={15} /> 我的订单
        </Link>

        <div className="fl-card fl-review-order-card">
          <div className="review-thumbs">{(order.items || []).slice(0, 4).map((item) =>
            <FoodPhoto key={item.id} src={item.imageUrl} />)}</div>
          <div className="fl-list-head">
            <h1>{order.restaurantName}</h1>
            <span className="fl-tag fl-tag-muted">{order.orderNo}</span>
          </div>
          {dishes.length ? (
            <p className="fl-meta">
              <Icon name="utensils" size={13} style={{ display: 'inline-block', verticalAlign: '-2px', marginRight: 4 }} />
              {dishes.join('、')}
            </p>
          ) : null}
          <p className="fl-meta">实付 {fmtMoney(order.totalCents)}</p>
        </div>

        {!canReview ? (
          <div className="fl-card fl-empty-v2">
            <h2>订单结算后才能评价</h2>
            <p className="fl-muted">当前订单状态：{order.statusText}，待平台完成支付结算后即可评价。</p>
            <Link className="fl-btn fl-btn-ghost fl-btn-block" style={{ marginTop: 10 }} to="/orders">
              返回我的订单
            </Link>
          </div>
        ) : (
          <form onSubmit={submit} className="fl-card fl-review-form">
            <StarInput label="商家菜品质量" value={restaurantRating} onChange={setRestaurantRating} />
            {order.riderId ? (
              <StarInput
                label={`骑手服务（${order.riderName || '配送员'}）`}
                value={riderRating}
                onChange={setRiderRating}
                size={28}
              />
            ) : null}

            <div className="fl-rate-divider" />

            <div className="fl-rev-editor">
              <label htmlFor="opinion" className="fl-label">文字评价</label>
              <textarea id="opinion"
                className="fl-input fl-textarea"
                rows={4}
                maxLength={400}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder="说说菜品口味、分量、包装和配送体验吧～"
              />
              <div className="fl-rev-count">{finalContent.length}/500</div>
              <div className="fl-rev-quick">
                <span className="fl-meta">快捷标签：</span>
                {quickTags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    className={'fl-rev-quick-tag' + (selectedTags.includes(tag) ? ' is-active' : '')}
                    aria-pressed={selectedTags.includes(tag)} onClick={() => toggleTag(tag)}
                  >
                    {tag}
                  </button>
                ))}
              </div>

              <div className="fl-rev-upload">
                <div className="fl-list-head" style={{ marginBottom: 0 }}>
                  <span className="fl-label" style={{ marginBottom: 0 }}>
                    添加图片
                  </span>
                  <span className="fl-meta">
                    {images.length}/9 张（选填，单张不超过 5MB）
                  </span>
                </div>
                <div className="fl-rev-img-grid">
                  {images.map((url, idx) => (
                    <div key={url + idx} className="fl-rev-img-item">
                      <img src={url} alt={`评价图片${idx + 1}`} />
                      <button
                        type="button"
                        className="fl-rev-img-del"
                        aria-label="删除图片"
                        onClick={() => removeImage(idx)}
                      >
                        <Icon name="x" size={14} />
                      </button>
                    </div>
                  ))}
                  {images.length < 9 ? (
                    <button
                      type="button"
                      className="fl-rev-img-add"
                      onClick={() => fileRef.current && fileRef.current.click()}
                      disabled={uploading || saving}
                    >
                      {uploading ? (
                        <span>上传中…</span>
                      ) : (
                        <>
                          <Icon name="plus" size={22} />
                          <span>添加图片</span>
                        </>
                      )}
                    </button>
                  ) : null}
                </div>
                <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={pickImages} />
              </div>
            </div>

            <div className="fl-switch-row">
              <div>
                <b>匿名评价</b>
                <p className="fl-meta">开启后评价将以「匿名用户」展示，其他食客看不到你的姓名。</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={anonymous}
                aria-label="匿名评价"
                className={'fl-toggle' + (anonymous ? ' on' : '')}
                onClick={() => setAnonymous((v) => !v)}
              >
                <i />
                <span>{anonymous ? '已匿名' : '实名展示'}</span>
              </button>
            </div>

            {existing && existing.merchantReply ? (
              <div className="fl-rev-reply" style={{ marginTop: 12 }}>
                <b>商家回复</b>
                <p>{existing.merchantReply}</p>
              </div>
            ) : null}

            <div className="fl-rev-ai-tip">
              <Icon name="sparkles" size={16} />
              <span>提交后 AI 会自动分析评价情感与体验方面，并更新店铺口碑摘要；评价提交后仍可修改或删除。</span>
            </div>

            <button type="submit" className="fl-btn fl-btn-primary fl-btn-block" disabled={saving || uploading}>
              {saving ? '提交中…' : existing ? '保存修改' : '提交评价'}
            </button>
            {existing ? (
              <button
                type="button"
                className="fl-btn fl-btn-ghost fl-btn-block fl-rev-delete"
                onClick={removeReview}
                style={{ marginTop: 10 }}
              >
                删除评价
              </button>
            ) : null}
          </form>
        )}
      </div>
    </>
  );
}
