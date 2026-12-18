import React, { useState, useEffect, useRef } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  TextField,
  MenuItem,
  Box,
  Grid,
  FormControlLabel,
  Checkbox,
  CircularProgress,
  Typography,
  IconButton,
  Chip,
  Autocomplete,
  Alert,
  createFilterOptions,
} from '@mui/material';
import { Add as AddIcon } from '@mui/icons-material';
import { alpha } from '@mui/material/styles';
import useAssetStore from '../store/useAssetStore';
import useAuthStore from '../store/useAuthStore';
import { Asset, AssetFormData, AssetTypeItem, AssetStatusItem, CodePrefixItem } from '../types';
import api from '../services/api';
import dayjs from 'dayjs';
import { macFieldLabels, macFormatError, normalizeMacAddress } from '../../server/src/utils/asset-values';

interface AssetFormProps {
  open: boolean;
  editingAsset: Asset | null;
  onClose: () => void;
}

type UserOption = { username: string; displayName: string; cnName?: string; realName?: string };

const filterUsers = createFilterOptions<UserOption>({
  stringify: ({ displayName, username, cnName, realName }) => [displayName, username, cnName, realName].join(' '),
});

const networkFields = [
  { key: 'wiredMacs', label: macFieldLabels.wiredMacs, placeholder: '输入有线 MAC 地址后回车添加' },
  { key: 'wirelessMacs', label: macFieldLabels.wirelessMacs, placeholder: '输入无线 MAC 地址后回车添加' },
  { key: 'bmcMacs', label: macFieldLabels.bmcMacs, placeholder: '例如 00:11:22:AA:BB:CC，回车添加' },
  { key: 'hostnames', label: '主机名', placeholder: '输入主机名后回车添加' },
] as const;
type NetworkField = typeof networkFields[number]['key'];
const emptyNetworkDrafts: Record<NetworkField, string> = { wiredMacs: '', wirelessMacs: '', bmcMacs: '', hostnames: '' };

const FormSectionTitle = ({ children }: { children: React.ReactNode }) => (
  <Grid item xs={12}>
    <Typography component="h3" variant="subtitle2" sx={{
      px: 1.5, py: 0.75, fontWeight: 700, color: 'primary.main', borderRadius: 1,
      bgcolor: (theme) => alpha(theme.palette.primary.main, 0.09),
    }}>{children}</Typography>
  </Grid>
);

const MultiValueField = ({
  label, placeholder, values, inputValue, onInputChange, onAdd, onRemove, error, inputRef,
}: {
  label: string;
  placeholder: string;
  values: string[];
  inputValue: string;
  onInputChange: (value: string) => void;
  onAdd: () => void;
  onRemove: (index: number) => void;
  error?: string;
  inputRef?: React.Ref<HTMLInputElement>;
}) => {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary" sx={{ mb: 0.5, display: 'block' }}>
        {label}
      </Typography>
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'flex-start', mb: 0.5 }}>
        <TextField
          size="small"
          placeholder={placeholder}
          value={inputValue}
          onChange={(e) => onInputChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              onAdd();
            }
          }}
          onBlur={onAdd}
          error={!!error}
          helperText={error}
          inputRef={inputRef}
          inputProps={{ 'aria-label': label, spellCheck: false }}
          sx={{ flex: 1, minWidth: 0 }}
        />
        <IconButton size="small" aria-label={`添加${label}`} onMouseDown={(e) => e.preventDefault()}
          onClick={onAdd} disabled={!inputValue.trim()} color="primary" sx={{ mt: 0.5 }}>
          <AddIcon fontSize="small" />
        </IconButton>
      </Box>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
        {values.map((v, i) => (
          <Chip
            key={i}
            label={v}
            size="small"
            onDelete={() => onRemove(i)}
            sx={{ fontFamily: 'monospace', fontSize: '0.75rem' }}
          />
        ))}
      </Box>
    </Box>
  );
};

const AssetForm: React.FC<AssetFormProps> = ({ open, editingAsset, onClose }) => {
  const addAsset = useAssetStore((s) => s.addAsset);
  const updateAsset = useAssetStore((s) => s.updateAsset);

  const [assetTypes, setAssetTypes] = useState<AssetTypeItem[]>([]);
  const [assetStatuses, setAssetStatuses] = useState<AssetStatusItem[]>([]);
  const [assetLocations, setAssetLocations] = useState<string[]>([]);
  const [detailedLocations, setDetailedLocations] = useState<string[]>([]);
  const [codePrefixes, setCodePrefixes] = useState<CodePrefixItem[]>([]);
  const [departments, setDepartments] = useState<{ id: string; name: string }[]>([]);
  const [userOptions, setUserOptions] = useState<UserOption[]>([]);

  const [autoGenerateCode, setAutoGenerateCode] = useState<boolean>(!editingAsset);
  const [formData, setFormData] = useState<AssetFormData>({
    assetCode: '',
    name: '',
    type: '',
    model: '',
    serialNumber: '',
    department: '',
    user: '',
    ownerUsername: '',
    purchaseDate: '',
    status: '在用',
    location: '',
    detailedLocation: '',
    remark: '',
    wiredMacs: [],
    wirelessMacs: [],
    bmcMacs: [],
    hostnames: [],
  });

  const [errors, setErrors] = useState<Partial<Record<keyof AssetFormData, string>>>({});
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState('');
  const networkInputs = useRef<Partial<Record<NetworkField, HTMLInputElement | null>>>({});
  const [networkDrafts, setNetworkDrafts] = useState(emptyNetworkDrafts);
  const [ownerEdited, setOwnerEdited] = useState(false);
  const [nameOnly, setNameOnly] = useState(false);
  const superAdmin = useAuthStore((state) => state.currentUser?.role === 'super_admin');
  // 列表中的 ownerUsername 可能来自按姓名推断的关联；编辑时只采用实际绑定的账号。
  const savedOwner = editingAsset?.linkedOwnerUsername ?? editingAsset?.ownerUsername ?? '';
  const codeLocked = !!editingAsset && !superAdmin;
  const ownershipLocked = !superAdmin && !!editingAsset && !!(editingAsset.user || savedOwner);
  const typedName = formData.user.trim();
  const typedOwner = !ownershipLocked && ownerEdited && !formData.ownerUsername && !!typedName;
  const matchOwnerByName = typedOwner && !nameOnly;
  const matches = matchOwnerByName ? userOptions.filter(({ username, cnName, realName }) =>
    typedName === username || typedName === cnName?.trim() || typedName === realName?.trim(),
  ) : [];
  const matchedOwner = matches.length === 1 ? matches[0].username : '';
  const ownerHelp = ownershipLocked ? '更换使用人请通过资产列表的「转交」办理' :
    typedOwner && nameOnly ? '本次只登记姓名，不绑定登录账号' :
    matchedOwner ? `保存时将匹配登录账号：${matchedOwner}` :
    matches.length > 1 ? '找到多个匹配账号，请从下拉列表选择；直接保存只登记姓名' :
    '可选择账号，也可手输姓名；唯一匹配时自动关联';

  useEffect(() => {
    if (open) {
      api.get('/asset-types').then((res) => { setAssetTypes(res.data.data || []); }).catch(() => { setAssetTypes([]); });
      api.get('/asset-statuses').then((res) => { setAssetStatuses(res.data.data || []); }).catch(() => { setAssetStatuses([]); });
      api.get('/asset-locations').then((res) => {
        setAssetLocations((res.data.data as { name: string }[]).map(({ name }) => name));
      }).catch(() => { setAssetLocations([]); });
      api.get('/asset-detailed-locations').then((res) => {
        setDetailedLocations((res.data.data as { name: string }[]).map(({ name }) => name));
      }).catch(() => { setDetailedLocations([]); });
      api.get('/code-prefixes').then((res) => { setCodePrefixes(res.data.data || []); }).catch(() => { setCodePrefixes([]); });
      api.get('/users/options').then((res) => { setUserOptions(res.data.data || []); }).catch(() => { setUserOptions([]); });
      // 部门实时拉取，确保其他会话新增的部门立即可选
      api.get('/departments').then((res) => { setDepartments(res.data.data || []); }).catch(() => { setDepartments([]); });
    }
  }, [open]);

  useEffect(() => {
    if (editingAsset) {
      setFormData({
        assetCode: editingAsset.assetCode,
        name: editingAsset.name,
        type: editingAsset.type,
        model: editingAsset.model,
        serialNumber: editingAsset.serialNumber ?? '',
        department: editingAsset.department,
        user: editingAsset.user,
        ownerUsername: savedOwner,
        purchaseDate: editingAsset.purchaseDate,
        status: editingAsset.status,
        location: editingAsset.location,
        detailedLocation: editingAsset.detailedLocation ?? '',
        remark: editingAsset.remark,
        wiredMacs: Array.isArray(editingAsset.wiredMacs) ? editingAsset.wiredMacs : [],
        wirelessMacs: Array.isArray(editingAsset.wirelessMacs) ? editingAsset.wirelessMacs : [],
        bmcMacs: editingAsset.bmcMacs ?? [],
        hostnames: Array.isArray(editingAsset.hostnames) ? editingAsset.hostnames : [],
      });
      setAutoGenerateCode(false);
    } else {
      setFormData({
        assetCode: '',
        name: '',
        type: '',
        model: '',
        serialNumber: '',
        department: '',
        user: '',
        ownerUsername: '',
        purchaseDate: '',
        status: assetStatuses.length > 0 ? assetStatuses[0].name : '在用',
        location: '',
        detailedLocation: '',
        remark: '',
        wiredMacs: [],
        wirelessMacs: [],
        bmcMacs: [],
        hostnames: [],
      });
      setAutoGenerateCode(true);
    }
    setErrors({});
    setNetworkDrafts(emptyNetworkDrafts);
    setSubmitError('');
    setOwnerEdited(false);
    setNameOnly(false);
  }, [editingAsset, open, savedOwner]);

  // 当assetStatuses异步加载完成后，更新新建表单的默认状态
  useEffect(() => {
    if (!editingAsset && assetStatuses.length > 0 && formData.status === '在用') {
      setFormData((prev) => ({ ...prev, status: assetStatuses[0].name }));
    }
  }, [assetStatuses, editingAsset]);

  // 计算当前部门对应的编号预览（仅供展示，不调用API递增计数器）
  // 匹配优先级：部门精确匹配 → 部门为空的全局默认配置 → ZC兜底
  const selectedPrefix = codePrefixes.find((p) => p.department === formData.department)
    || codePrefixes.find((p) => !p.department);
  const previewCode = autoGenerateCode && formData.department
    ? `${selectedPrefix ? selectedPrefix.prefix : 'ZC'}${selectedPrefix?.suffix || ''}${'X'.repeat(selectedPrefix?.numberWidth || 4)}`
    : '';

  const handleChange = (field: keyof AssetFormData, value: string) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
    if (errors[field]) {
      setErrors((prev) => ({ ...prev, [field]: undefined }));
    }
  };

  const addNetworkValue = (key: NetworkField) => {
    const draft = networkDrafts[key].trim();
    if (!draft) return;
    const value = key === 'hostnames' ? draft : normalizeMacAddress(draft);
    if (key !== 'hostnames' && value === null) {
      setErrors((prev) => ({ ...prev, [key]: macFormatError(key) }));
      return;
    }
    if (!value) return;
    setFormData((prev) => ({ ...prev, [key]: [...new Set([...(prev[key] ?? []), value])] }));
    setNetworkDrafts((prev) => ({ ...prev, [key]: '' }));
  };

  const validate = (drafts: ReadonlyArray<readonly [NetworkField, string | null]>): boolean => {
    const newErrors: Partial<Record<keyof AssetFormData, string>> = {};
    if (!autoGenerateCode && !formData.assetCode.trim()) newErrors.assetCode = '资产编号不能为空';
    if (!formData.name.trim()) newErrors.name = '资产名称不能为空';
    if (!formData.department) newErrors.department = '请选择使用部门';
    for (const [key, draft] of drafts) {
      if (key !== 'hostnames' && draft === null) newErrors[key] = macFormatError(key);
    }
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async () => {
    if (submitting) return;
    const drafts = networkFields.map(({ key }) =>
      [key, key === 'hostnames' ? networkDrafts[key].trim() : normalizeMacAddress(networkDrafts[key])] as const);
    if (!validate(drafts)) {
      const invalid = drafts.find(([, draft]) => draft === null);
      if (invalid) networkInputs.current[invalid[0]]?.focus();
      return;
    }
    setSubmitError('');
    setSubmitting(true);
    const submitData = { ...formData };
    for (const [key, draft] of drafts) {
      if (draft) submitData[key] = [...new Set([...(formData[key] ?? []), draft])];
    }
    // 自动生成模式下，清空assetCode让后端生成
    if (autoGenerateCode && !editingAsset) {
      submitData.assetCode = '';
    }
    try {
      const { assetCode, user, ownerUsername, ...metadata } = submitData;
      const success = editingAsset
        ? await updateAsset(editingAsset.id, {
          ...metadata,
          ...(!codeLocked && assetCode !== editingAsset.assetCode ? { assetCode } : {}),
          ...(!ownershipLocked && (user !== editingAsset.user || ownerUsername !== savedOwner || matchOwnerByName)
            ? { user, ownerUsername, matchOwnerByName } : {}),
        })
        : await addAsset({ ...submitData, matchOwnerByName });
      if (success) onClose();
    } catch (err) {
      const message = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      const macField = networkFields.find(({ key, label }) => key !== 'hostnames' && message?.startsWith(label));
      if (macField && message) {
        setErrors((prev) => ({ ...prev, [macField.key]: message }));
        networkInputs.current[macField.key]?.focus();
      } else {
        setSubmitError(message || '保存失败，请重试');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const savedLocation = editingAsset?.location;
  const locationOptions = savedLocation && !assetLocations.includes(savedLocation)
    ? [savedLocation, ...assetLocations]
    : assetLocations;

  return (
    <Dialog open={open} onClose={submitting ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ fontWeight: 600 }}>
        {editingAsset ? '编辑资产' : '新增资产'}
      </DialogTitle>
      <DialogContent dividers>
        {submitError && <Alert severity="error" sx={{ mb: 1 }}>{submitError}</Alert>}
        {superAdmin && !!editingAsset?.transferPending && (formData.ownerUsername || matchedOwner) !== savedOwner && (
          <Alert severity="warning" sx={{ mb: 1 }}>修改归属账号后，这台资产现有的待审批转交申请将失效。</Alert>
        )}
        <Grid container spacing={2}>
          <FormSectionTitle>基本信息</FormSectionTitle>
          {!editingAsset && (
            <Grid item xs={12}>
              <FormControlLabel
                control={
                  <Checkbox
                    checked={autoGenerateCode}
                    onChange={(e) => setAutoGenerateCode(e.target.checked)}
                    color="primary"
                  />
                }
                label="自动生成编号"
              />
              {autoGenerateCode && previewCode && (
                <Typography variant="caption" color="text.secondary" sx={{ ml: 4, display: 'block' }}>
                  预计编号格式：{previewCode}（提交时自动分配序号）
                </Typography>
              )}
              {autoGenerateCode && !formData.department && (
                <Typography variant="caption" color="warning.main" sx={{ ml: 4, display: 'block' }}>
                  请先选择部门，系统将根据部门前缀自动生成编号
                </Typography>
              )}
            </Grid>
          )}
          {!autoGenerateCode || editingAsset ? (
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                label={codeLocked ? '资产编号（不可修改）' : '资产编号'}
                required={!codeLocked}
                value={formData.assetCode}
                onChange={(e) => handleChange('assetCode', e.target.value)}
                error={!!errors.assetCode}
                helperText={errors.assetCode}
                size="small"
                placeholder={editingAsset ? '' : '请输入资产编号'}
                disabled={codeLocked}
              />
            </Grid>
          ) : null}
          <Grid item xs={12} sm={!editingAsset && autoGenerateCode ? 12 : 6}>
            <TextField
              fullWidth
              label="资产名称"
              required
              value={formData.name}
              onChange={(e) => handleChange('name', e.target.value)}
              error={!!errors.name}
              helperText={errors.name}
              size="small"
            />
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField
              fullWidth
              select
              label="资产类型"
              value={formData.type}
              onChange={(e) => handleChange('type', e.target.value)}
              size="small"
            >
              {assetTypes.map((t) => (
                <MenuItem key={t.id} value={t.name}>{t.name}</MenuItem>
              ))}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField
              fullWidth
              label="资产型号"
              value={formData.model}
              onChange={(e) => handleChange('model', e.target.value)}
              size="small"
              placeholder="选填"
            />
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField
              fullWidth
              label="SN号"
              value={formData.serialNumber}
              onChange={(e) => handleChange('serialNumber', e.target.value)}
              size="small"
              placeholder="选填"
            />
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField
              fullWidth
              select
              label="资产状态"
              value={formData.status}
              onChange={(e) => handleChange('status', e.target.value)}
              size="small"
            >
              {assetStatuses.map((s) => (
                <MenuItem key={s.id} value={s.name}>{s.name}</MenuItem>
              ))}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField
              fullWidth
              label="购入日期"
              type="date"
              value={formData.purchaseDate}
              onChange={(e) => handleChange('purchaseDate', e.target.value)}
              size="small"
              InputLabelProps={{ shrink: true }}
            />
          </Grid>
          <FormSectionTitle>归属与位置</FormSectionTitle>
          <Grid item xs={12} sm={6}>
            <TextField
              fullWidth
              select
              label="使用部门"
              required
              value={formData.department}
              onChange={(e) => handleChange('department', e.target.value)}
              error={!!errors.department}
              helperText={errors.department}
              size="small"
            >
              {departments.map((d) => (
                <MenuItem key={d.id} value={d.name}>{d.name}</MenuItem>
              ))}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={6}>
            <Autocomplete
              freeSolo
              disabled={ownershipLocked}
              options={userOptions}
              filterOptions={filterUsers}
              getOptionLabel={(option) => (typeof option === 'string' ? option : option.displayName)}
              isOptionEqualToValue={(option, value) => option.username === value.username}
              value={formData.ownerUsername
                ? (userOptions.find((o) => o.username === formData.ownerUsername) || { username: formData.ownerUsername, displayName: formData.user })
                : (formData.user || null)}
              inputValue={formData.user}
              onChange={(_e, newValue) => {
                if (newValue && typeof newValue !== 'string') {
                  setOwnerEdited(false);
                  setFormData((prev) => ({ ...prev, user: newValue.displayName, ownerUsername: newValue.username }));
                } else {
                  setOwnerEdited(true);
                  setFormData((prev) => ({ ...prev, user: newValue || '', ownerUsername: '' }));
                }
              }}
              onInputChange={(_e, newInput, reason) => {
                if (reason === 'input') {
                  setOwnerEdited(true);
                  setFormData((prev) => ({ ...prev, user: newInput, ownerUsername: '' }));
                }
              }}
              renderOption={(props, option) => (
                <Box component="li" {...props} key={option.username}>
                  <Box>
                    <Typography variant="body2" sx={{ fontWeight: 500 }}>{option.displayName}</Typography>
                    <Typography variant="caption" color="text.secondary">{option.username}</Typography>
                  </Box>
                </Box>
              )}
              renderInput={(params) => (
                <TextField {...params} fullWidth label="使用人" helperText={ownerHelp} size="small" />
              )}
            />
            {typedOwner && (
              <FormControlLabel sx={{ ml: 0 }}
                control={<Checkbox size="small" checked={nameOnly} onChange={(event) => setNameOnly(event.target.checked)} />}
                label={<Typography variant="caption">仅登记姓名，不绑定账号</Typography>}
              />
            )}
          </Grid>
          <Grid item xs={12} sm={6}>
            <Autocomplete
              size="small"
              options={locationOptions}
              value={formData.location || null}
              onChange={(_, location) => handleChange('location', location ?? '')}
              noOptionsText={locationOptions.length ? '没有匹配的位置' : '请先在「资产位置」中添加预设'}
              renderInput={(params) => <TextField {...params} label="存放位置" />}
            />
          </Grid>
          <Grid item xs={12} sm={6}>
            <Autocomplete
              freeSolo
              forcePopupIcon
              size="small"
              options={detailedLocations}
              value={formData.detailedLocation || null}
              inputValue={formData.detailedLocation}
              onChange={(_, value) => handleChange('detailedLocation', value ?? '')}
              onInputChange={(_, value, reason) => {
                if (reason === 'input' || reason === 'clear') handleChange('detailedLocation', value);
              }}
              renderInput={(params) => <TextField {...params} label="详细位置" placeholder="选择预设或直接填写" />}
            />
          </Grid>
          <FormSectionTitle>网络信息（选填）</FormSectionTitle>
          {networkFields.map(({ key, label, placeholder }) => (
            <Grid item xs={12} sm={6} key={key}>
              <MultiValueField
                label={label}
                placeholder={placeholder}
                values={formData[key] ?? []}
                inputValue={networkDrafts[key]}
                inputRef={(input) => { networkInputs.current[key] = input; }}
                error={errors[key]}
                onInputChange={(value) => {
                  setNetworkDrafts((prev) => ({ ...prev, [key]: value }));
                  if (errors[key]) setErrors((prev) => ({ ...prev, [key]: undefined }));
                }}
                onAdd={() => addNetworkValue(key)}
                onRemove={(index) => {
                  setFormData((prev) => ({ ...prev, [key]: (prev[key] ?? []).filter((_, i) => i !== index) }));
                }}
              />
            </Grid>
          ))}
          <FormSectionTitle>备注</FormSectionTitle>
          <Grid item xs={12}>
            <TextField
              fullWidth
              placeholder="填写备注（选填）"
              inputProps={{ 'aria-label': '备注' }}
              multiline
              rows={2}
              value={formData.remark}
              onChange={(e) => handleChange('remark', e.target.value)}
              size="small"
            />
          </Grid>
        </Grid>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2, flexWrap: 'wrap' }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>取消</Button>
        <Button variant="contained" onClick={handleSubmit} sx={{ textTransform: 'none' }} disabled={submitting}>
          {submitting ? <CircularProgress size={20} /> : null}
          {editingAsset ? '保存修改' : '确认新增'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default AssetForm;
