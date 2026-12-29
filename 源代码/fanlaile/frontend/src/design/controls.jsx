import { useEffect, useId, useRef, useState } from 'react';
import { Icon } from '../icons';

// 业务图片仅来自接口。缺图时使用中性占位，避免拿另一家店的照片来代替。
export function FoodPhoto({ src, alt = '', className = '', icon = 'utensils', eager = false }) {
  const [broken, setBroken] = useState('');
  return (
    <span className={'food-photo ' + className}>
      {src && broken !== src ? (
        <img src={src} alt={alt} loading={eager ? 'eager' : 'lazy'} decoding="async" onError={() => setBroken(src)} />
      ) : (
        <span className="food-placeholder" role="img" aria-label={alt || '暂无图片'}>
          <Icon name={icon} size={28} />
        </span>
      )}
    </span>
  );
}

// 原生 dialog 保证焦点留在弹层、关闭后返回触发按钮；移动端切换为底部抽屉。
export function Sheet({ title, children, onClose, className = '', action }) {
  const ref = useRef(null);
  const label = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      dialog.close();
      document.body.style.overflow = previous;
    };
  }, []);
  return (
    <dialog className={'ui-sheet ' + className} ref={ref} aria-labelledby={label}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === ref.current) onClose(); }}>
      <div className="ui-sheet-content">
        <header>
          <h2 id={label}>{title}</h2>
          {action}
          <button className="icon-button" type="button" aria-label="关闭" onClick={onClose}><Icon name="x" /></button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function Blank({ icon = 'clipboard', title, text, children }) {
  return (
    <div className="ui-empty" role="status">
      <span><Icon name={icon} size={32} /></span>
      <strong>{title}</strong>
      {text && <p>{text}</p>}
      {children}
    </div>
  );
}

export function OrderItems({ items = [] }) {
  return (
    <ul className="order-lines">
      {items.map((item, index) => (
        <li key={item.id || index}>
          <FoodPhoto src={item.imageUrl} />
          <span>{item.dishName}</span>
          <b>× {item.quantity}</b>
        </li>
      ))}
    </ul>
  );
}
