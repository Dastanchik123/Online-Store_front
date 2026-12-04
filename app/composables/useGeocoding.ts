import { useApi } from "./useApi";

export interface GeoAddress {
  found: boolean;
  address: string;
  precise: boolean;
  parts: {
    country: string | null;
    region: string | null;
    district: string | null;
    settlement: string | null;
    street: string | null;
    house: string | null;
  };
}

export interface GeoSearchResult {
  title: string;
  subtitle: string;
  lat: number;
  lng: number;
  bounds: [[number, number], [number, number]] | null;
}

// retry: 0 — $fetch по умолчанию повторяет GET после 429/503, а лишние
// запросы к геокодеру только удлиняют очередь
const REQUEST_OPTIONS = { retry: 0, timeout: 15000 };

export const useGeocoding = () => {
  const api = useApi();

  const reverseGeocode = (lat: number, lng: number): Promise<GeoAddress> =>
    api.apiFetch("/geocode/reverse", {
      ...REQUEST_OPTIONS,
      query: { lat: lat.toFixed(7), lng: lng.toFixed(7) },
    }) as Promise<GeoAddress>;

  const searchAddress = async (
    q: string,
    near?: { lat: number; lng: number },
  ): Promise<GeoSearchResult[]> => {
    const response: any = await api.apiFetch("/geocode/search", {
      ...REQUEST_OPTIONS,
      query: {
        q,
        ...(near
          ? { lat: near.lat.toFixed(5), lng: near.lng.toFixed(5) }
          : {}),
      },
    });
    return response?.results || [];
  };

  return { reverseGeocode, searchAddress };
};
