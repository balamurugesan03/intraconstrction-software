import axios from 'axios';
import { toast } from 'sonner';

export const api = axios.create({ baseURL: `${import.meta.env.BASE_URL}api` });

api.interceptors.request.use((config) => {
  const token = sessionStorage.getItem('token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err.response?.status === 401 && !err.config.url.includes('/auth/login')) {
      sessionStorage.removeItem('token');
      window.dispatchEvent(new Event('auth:logout'));
    }
    return Promise.reject(err);
  },
);

export const errMsg = (e) => e?.response?.data?.message || e?.message || 'Something went wrong';
export const toastError = (e) => toast.error(errMsg(e));

export const get = (url, params) => api.get(url, { params }).then((r) => r.data);
export const post = (url, body) => api.post(url, body).then((r) => r.data);
export const put = (url, body) => api.put(url, body).then((r) => r.data);
export const del = (url) => api.delete(url).then((r) => r.data);

/** Uploads files (max 10 per request, 20 MB each). onProgress receives 0–100. */
export async function uploadFiles(files, onProgress) {
  const out = [];
  const list = [...files];
  const total = list.reduce((s, f) => s + (f.size || 0), 0) || 1;
  let done = 0;
  for (let i = 0; i < list.length; i += 10) {
    const chunk = list.slice(i, i + 10);
    const fd = new FormData();
    for (const f of chunk) fd.append('files', f);
    const size = chunk.reduce((s, f) => s + (f.size || 0), 0);
    const { data } = await api.post('/uploads', fd, {
      onUploadProgress: (e) => onProgress?.(Math.min(99, Math.round(((done + (e.loaded / (e.total || 1)) * size) / total) * 100))),
    });
    done += size;
    out.push(...data.files);
  }
  onProgress?.(100);
  return out;
}
