import { create } from 'zustand';
import api from '../services/api';

interface Branding {
  companyName: string;
  companyLogo: string;
}

interface BrandingStore extends Branding {
  loadBranding: () => Promise<void>;
  updateBranding: (branding: Partial<Branding>) => void;
}

const useBrandingStore = create<BrandingStore>()((set) => ({
  companyName: '',
  companyLogo: '',
  loadBranding: async () => {
    try {
      const { data } = await api.get('/system-info');
      set({
        companyName: data.data?.company_name || '',
        companyLogo: data.data?.company_logo || '',
      });
    } catch {
      // 请求失败时保留上次加载的企业信息。
    }
  },
  updateBranding: (branding) => set(branding),
}));

export default useBrandingStore;
