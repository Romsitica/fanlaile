import { Icon } from '../icons';

export function SaveShop({ shop, selected, pending, onToggle, label = false }) {
  const text = selected ? '取消收藏' : '收藏';
  return (
    <button type="button" className={'save-shop' + (label ? ' has-label' : '')}
      aria-pressed={selected} aria-label={text + shop.name} title={text}
      disabled={pending} onClick={onToggle}>
      <Icon name="heart" size={18} fill={selected ? 'currentColor' : 'none'} />
      {label && (selected ? '已收藏' : '收藏店铺')}
    </button>
  );
}
