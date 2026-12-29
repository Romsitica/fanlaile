import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Icon } from '../icons';
import { Sheet } from './controls';

export function useDeskTab(tabs) {
  const { hash } = useLocation();
  return tabs.find(([key]) => '#' + key === hash)?.[0] || tabs[0][0];
}

// 侧栏与手机菜单共享同一组栏目。用 hash 保留刷新位置，兼容原有 #ai 入口。
export default function Desk({ tabs, groups, tab, children, right, primary }) {
  const [more, setMore] = useState(false);
  const navigate = useNavigate();
  const active = tabs.find(([key]) => key === tab);
  const favorites = primary || tabs.slice(0, 4).map(([key]) => key);
  const select = (key) => {
    setMore(false);
    if (key === tab) window.scrollTo({ top: 0, behavior: 'instant' });
    else navigate('/#' + key);
  };
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
    setMore(false);
  }, [tab]);

  const button = (key, side) => {
    const [, label, icon] = tabs.find(([id]) => id === key);
    return (
      <button key={key} type="button" className={(side ? 'fl-side-btn' : '') + (key === tab ? ' is-active' : '')}
        aria-current={key === tab ? 'page' : undefined} onClick={() => select(key)}>
        <Icon name={icon} size={side ? 19 : 21} /><span>{label}</span>
      </button>
    );
  };
  const menu = groups.map((group) => (
    <div key={group.label} className="fl-side-group">
      <small>{group.label}</small>
      {group.keys.map((key) => button(key, true))}
    </div>
  ));

  return (
    <>
      <div className="fl-layout">
        <aside className="fl-side" aria-label="工作台菜单">{menu}</aside>
        <main className="fl-workspace">
          <div className="fl-ws-head">
            <h1>{active[1]}</h1>
            {right}
          </div>
          <div className="fl-ws-body" key={tab}>{children}</div>
        </main>
      </div>
      <nav className="desk-dock" aria-label="常用功能">
        {favorites.map((key) => button(key, false))}
        <button type="button" aria-haspopup="dialog" aria-expanded={more}
          className={favorites.includes(tab) ? '' : 'is-active'} onClick={() => setMore(true)}>
          <Icon name="grid" size={20} /><span>更多</span>
        </button>
      </nav>
      {more && <Sheet title="全部功能" className="desk-more" onClose={() => setMore(false)}>{menu}</Sheet>}
    </>
  );
}
