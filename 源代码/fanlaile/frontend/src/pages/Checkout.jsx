import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { Icon } from '../icons';
import { UserTop, useToast } from '../ui';
import { fmtMoney } from '../utils';
import { FoodPhoto } from '../design/controls';

const PAY_OPTIONS = [
  ['wechat_qr', '微信收款码', '扫码转账后，返回订单确认支付'],
  ['alipay_qr', '支付宝收款码', '扫码转账后，返回订单确认支付'],
  ['cash', '货到付款', '送达时向骑手或商家支付'],
];

export default function Checkout() {
  const { shopId } = useParams();
  const { state } = useLocation();
  const nav = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const [cart] = useState(() => {
    try {
      return JSON.parse(sessionStorage.getItem('fl_cart_' + shopId) || '{}') || {};
    } catch (e) {
      return {};
    }
  });
  const items = useMemo(
    () => Object.entries(cart).map(([dishId, quantity]) => ({ dishId: Number(dishId), quantity })),
    [cart],
  );
  const [form, setForm] = useState({
    contactName: user?.realName || user?.nickname || '',
    contactPhone: user?.phone || '',
    addressText: '',
    note: '',
    payMethod: 'wechat_qr',
  });
  const [coords, setCoords] = useState(null);
  const [quote, setQuote] = useState(null);
  const [quoteError, setQuoteError] = useState('');
  const [loading, setLoading] = useState(true);
  const [locating, setLocating] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const loadQuote = useCallback(async () => {
    if (!items.length) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setQuoteError('');
    try {
      const res = await api.post('/orders/quote', {
        restaurantId: Number(shopId),
        items,
        lat: coords?.lat,
        lng: coords?.lng,
      });
      setQuote(res.quote);
    } catch (e) {
      setQuoteError(e.message);
    } finally {
      setLoading(false);
    }
  }, [shopId, items, coords]);

  useEffect(() => {
    loadQuote();
  }, [loadQuote]);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const locate = () => {
    if (!navigator.geolocation) {
      toast('当前浏览器不支持定位，将按起步价计算配送费', 'info');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setLocating(false);
        toast('已获取当前位置，正在重新计价', 'ok');
      },
      () => {
        setLocating(false);
        toast('定位失败' + (coords ? '，当前保留上次位置' : '，将按起步价计算配送费'), 'error');
      },
      { timeout: 8000 },
    );
  };

  const submit = async (e) => {
    e.preventDefault();
    if (submitting || locating || loading || !items.length) return;
    if (!form.contactName.trim()) return toast('请填写收货人姓名', 'error');
    if (!/^1[3-9]\d{9}$/.test(form.contactPhone.trim())) return toast('请填写正确的收货手机号', 'error');
    if (!form.addressText.trim()) return toast('请填写收货地址', 'error');
    if (quoteError) return toast(quoteError, 'error');
    setSubmitting(true);
    try {
      const res = await api.post('/orders', {
        restaurantId: Number(shopId),
        items,
        contactName: form.contactName.trim(),
        contactPhone: form.contactPhone.trim(),
        addressText: form.addressText.trim(),
        note: form.note.trim(),
        payMethod: form.payMethod,
        lat: coords?.lat,
        lng: coords?.lng,
      });
      try { sessionStorage.removeItem('fl_cart_' + shopId); } catch { /* 下单已成功 */ }
      if (form.payMethod === 'cash') {
        toast('下单成功，货到付款', 'ok');
        nav('/orders', { replace: true });
      } else {
        nav('/pay/' + res.order.id, { replace: true });
      }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  if (!items.length) {
    return (
      <>
        <UserTop />
        <div className="fl-page fl-page-narrow">
          <div className="fl-card fl-empty-v2">
            <h2>购物袋是空的</h2>
            <p className="fl-muted">先回店铺挑几样想吃的吧。</p>
            <Link className="fl-btn fl-btn-primary fl-btn-block" style={{ marginTop: 12 }} to={'/shops/' + shopId} state={state}>
              返回店铺
            </Link>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <UserTop />
      <main className="fl-page fl-page-wide order-check">
        <Link className="fl-back" to={'/shops/' + shopId} state={state}>
          <Icon name="arrowLeft" size={15} /> 返回店铺
        </Link>
      <div className="fl-head">
        <h1>确认订单</h1>
        <p>核对收货信息和餐品，再提交订单。</p>
      </div>

      {loading ? (
        <p className="fl-muted">正在计算价格…</p>
      ) : quoteError ? (
        <div className="fl-card">
          <h2>暂时无法结算</h2>
          <p className="fl-muted fl-danger">{quoteError}</p>
          <button className="fl-btn fl-btn-primary fl-btn-block" onClick={loadQuote}>重新计价</button>
          <Link className="fl-btn fl-btn-ghost fl-btn-block" style={{ marginTop: 12 }} to={'/shops/' + shopId} state={state}>
            返回店铺重新选择
          </Link>
        </div>
      ) : (
        <form className="checkout-grid" onSubmit={submit}>
          <div className="checkout-fields">
          <section className="fl-card delivery-info">
            <h3 className="fl-sub-title"><Icon name="mapPin" size={21} />收货信息</h3>
            <div className="delivery-contact">
            <label className="fl-field">
              <span className="fl-label">收货人</span>
              <input className="fl-input" autoComplete="name" maxLength={32} value={form.contactName} onChange={set('contactName')} placeholder="收货人姓名" />
            </label>
            <label className="fl-field">
              <span className="fl-label">联系电话</span>
              <input className="fl-input" type="tel" inputMode="numeric" autoComplete="tel" maxLength={11} value={form.contactPhone} onChange={set('contactPhone')} placeholder="11 位手机号" />
            </label>
            </div>
            <label className="fl-field">
              <span className="fl-label">收货地址</span>
              <textarea className="fl-input fl-textarea" autoComplete="street-address" rows={2} maxLength={200} value={form.addressText} onChange={set('addressText')} placeholder="楼栋、门牌号等详细地址" />
            </label>
            <div className="fl-actions">
              <button type="button" className="locate-action" onClick={locate} disabled={locating}>
                <Icon name="pin" size={16} />{locating ? '定位中…' : coords ? '已定位 · 重新定位' : '使用当前位置'}
              </button>
              <span className="fl-hint">用于计价和配送地图
                {coords && <button type="button" className="fl-link-btn" disabled={locating} onClick={() => setCoords(null)}>清除位置</button>}</span>
            </div>
            <label className="fl-field" style={{ marginTop: 12 }}>
              <span className="fl-label">备注（选填）</span>
              <input className="fl-input" maxLength={128} value={form.note} onChange={set('note')} placeholder="如：不要香菜、放门口" />
            </label>
          </section>

          <section className="fl-card">
            <h3 className="fl-sub-title"><Icon name="wallet" size={21} />支付方式</h3>
            <div className="fl-pay-options">
              {PAY_OPTIONS.map(([value, label, desc]) => (
                <label key={value} className={'fl-pay-option' + (form.payMethod === value ? ' is-active' : '')}>
                  <i className={'payment-symbol ' + value}><Icon name={value === 'cash' ? 'money' : value === 'wechat_qr' ? 'message' : 'qr'} size={18} /></i>
                  <input type="radio" name="payMethod" value={value} checked={form.payMethod === value} onChange={set('payMethod')} />
                  <span>
                    <b>{label}</b>
                    <em>{desc}</em>
                  </span>
                </label>
              ))}
            </div>
          </section>

          </div>
          <section className="fl-card checkout-bill">
            <h3 className="fl-sub-title"><Icon name="store" size={21} />{quote.restaurantName || '费用明细'}</h3>
            <div className="bill-items">
            {(quote.items || []).map((item) => (
              <div key={item.dishId} className="bill-row">
                <FoodPhoto src={item.imageUrl} />
                <span>{item.dishName}<small>× {item.quantity}</small></span>
                <b>{fmtMoney(item.subtotalCents)}</b>
              </div>
            ))}
            </div>
            <div className="fl-sum-row">
              <span>菜品小计</span>
              <b>{fmtMoney(quote.subtotalCents)}</b>
            </div>
            <div className="fl-sum-row">
              <span>配送费</span>
              <b>{quote.deliveryFeeCents === 0 ? '免配送费' : fmtMoney(quote.deliveryFeeCents)}</b>
            </div>
            <p className="fl-hint">{quote.deliveryDetail}</p>
            {quote.discountCents > 0 ? (
              <div className="fl-sum-row fl-sum-discount">
                <span>优惠{quote.promotionTitle ? `（${quote.promotionTitle}）` : ''}</span>
                <b>-{fmtMoney(quote.discountCents)}</b>
              </div>
            ) : (
              <p className="fl-hint">暂无可用优惠</p>
            )}
            {quote.eta ? (
              <div className="fl-eta-box">
                <div className="fl-list-head">
                  <b>预计送达：{quote.eta.etaText}</b>
                  {quote.eta.estimated ? <span className="fl-tag fl-tag-muted">按默认备餐时长估算</span> : null}
                </div>
                <p className="fl-meta">
                  {(quote.eta.breakdown || [])
                    .map((step) => `${step.label} ${step.minutes} 分钟`)
                    .join(' + ')}
                </p>
              </div>
            ) : null}
            <div className="checkout-total">
            <div className="fl-sum-row fl-sum-total">
              <span>实付合计</span>
              <b>{fmtMoney(quote.totalCents)}</b>
            </div>
            <button type="submit" className="fl-btn fl-btn-primary fl-btn-block fl-submit-big" disabled={submitting || locating || loading}>
              {submitting ? '提交中…' : form.payMethod === 'cash' ? '提交订单' : '提交并去支付'}
              <Icon name="arrow" size={17} />
            </button>
            </div>
          </section>
        </form>
      )}
      </main>
    </>
  );
}
