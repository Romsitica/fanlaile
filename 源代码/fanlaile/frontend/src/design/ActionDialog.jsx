import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Sheet } from './controls';

const AskContext = createContext(null);
export const useAsk = () => useContext(AskContext);

// 用户操作确认、原因填写、异常类型选择共用同一弹层。返回 null 表示放弃操作。
export function ActionProvider({ children }) {
  const { pathname } = useLocation();
  const [options, setOptions] = useState(null);
  const pending = useRef(null);
  const ask = useCallback((config) => new Promise((resolve) => {
    pending.current?.(null);
    pending.current = resolve;
    setOptions(config);
  }), []);
  const close = useCallback((answer = null) => {
    pending.current?.(answer);
    pending.current = null;
    setOptions(null);
  }, []);
  useEffect(() => { close(); }, [pathname, close]);
  return (
    <AskContext.Provider value={ask}>
      {children}
      {options && <ActionDialog {...options} close={close} />}
    </AskContext.Provider>
  );
}

function ActionDialog({
  title, description, close, label, initial = '', placeholder = '', choices, danger = false,
  confirm = '确定', required = true, maxLength = 200, extra,
}) {
  const [value, setValue] = useState(initial);
  const [choice, setChoice] = useState(choices?.[0]?.[0]);
  const invalid = Boolean(label && required && !value.trim());
  const submit = (event) => {
    event.preventDefault();
    if (!invalid) close({ value: value.trim(), choice });
  };
  return (
    <Sheet title={title} onClose={() => close()} className="action-dialog">
      <form onSubmit={submit}>
        {description && <p>{description}</p>}
        {extra}
        {choices && (
          <fieldset>
            <legend>异常类型</legend>
            {choices.map(([key, name]) => (
              <label key={key}>
                <input type="radio" name="issueType" checked={choice === key} onChange={() => setChoice(key)} />
                {name}
              </label>
            ))}
          </fieldset>
        )}
        {label && (
          <label className="fl-field">
            <span className="fl-label">{label}{required ? '' : '（选填）'}</span>
            <textarea rows={3} className="fl-input" value={value} required={required}
              maxLength={maxLength} placeholder={placeholder} onChange={(e) => setValue(e.target.value)} />
            <span className="fl-hint">{value.length} / {maxLength}</span>
          </label>
        )}
        <footer>
          <button className="fl-btn fl-btn-ghost" type="button" onClick={() => close()}>返回</button>
          <button className={'fl-btn ' + (danger ? 'danger-action' : 'fl-btn-primary')} type="submit" disabled={invalid}>
            {confirm}
          </button>
        </footer>
      </form>
    </Sheet>
  );
}
