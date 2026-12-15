import { useState } from 'react';
import { TextField } from '@mui/material';
import api from '../services/api';

export function useCatalogOrder<T>(endpoint: string, applyOrder: (items: T[]) => void, onError: (message: string) => void) {
  const [savingOrder, setSavingOrder] = useState(false);

  const move = async (id: string, position: number) => {
    if (savingOrder) return;
    setSavingOrder(true);
    try {
      const res = await api.post(`${endpoint}/reorder`, { id, position });
      applyOrder(res.data.data);
    } catch (err) {
      const message = (err as { response?: { data?: { message?: string } } })?.response?.data?.message || '保存顺序失败';
      onError(message);
    } finally {
      setSavingOrder(false);
    }
  };

  return { savingOrder, move };
}

export default function CatalogPositionInput({ name, position, count, disabled, onChange }: {
  name: string;
  position: number;
  count: number;
  disabled?: boolean;
  onChange: (position: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);

  const save = () => {
    if (draft === null) return;
    const value = Number(draft);
    const valid = /^\d+$/.test(draft.trim()) && Number.isSafeInteger(value) && value >= 1 && value <= count;
    setInvalid(!valid);
    setDraft(null);
    if (valid && !disabled && value !== position) onChange(value);
  };

  return (
    <TextField
      size="small"
      value={draft ?? String(position)}
      disabled={disabled}
      error={invalid}
      helperText={invalid ? `请输入 1–${count}` : undefined}
      onChange={(event) => { setDraft(event.target.value); setInvalid(false); }}
      onBlur={save}
      inputProps={{
        'aria-label': `${name}的序号`,
        inputMode: 'numeric',
        style: { textAlign: 'center', padding: '4px 6px', fontVariantNumeric: 'tabular-nums' },
        onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === 'Escape') {
            setDraft(null);
            setInvalid(false);
          }
        },
      }}
      sx={{ width: 76 }}
    />
  );
}
