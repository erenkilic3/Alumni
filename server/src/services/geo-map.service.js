/**
 * Location & Alumni World / Turkey Map Service
 *
 * Integrates Google Maps Geocoding API and Mapbox Geocoding API with a rich built-in
 * coordinate lookup fallback covering Turkish provinces and global tech hubs so the
 * interactive Alumni Map works immediately even before API keys are configured.
 */

const BUILTIN_CITY_COORDS = {
  // Turkey
  'istanbul': { lat: 41.0082, lng: 28.9784, country: 'Turkey', label: 'Istanbul, Turkey' },
  'ankara': { lat: 39.9334, lng: 32.8597, country: 'Turkey', label: 'Ankara, Turkey' },
  'izmir': { lat: 38.4237, lng: 27.1428, country: 'Turkey', label: 'Izmir, Turkey' },
  'corum': { lat: 40.5506, lng: 34.9556, country: 'Turkey', label: 'Çorum, Turkey' },
  'bursa': { lat: 40.1885, lng: 29.0610, country: 'Turkey', label: 'Bursa, Turkey' },
  'antalya': { lat: 36.8969, lng: 30.7133, country: 'Turkey', label: 'Antalya, Turkey' },
  'eskisehir': { lat: 39.7767, lng: 30.5206, country: 'Turkey', label: 'Eskişehir, Turkey' },
  'konya': { lat: 37.8746, lng: 32.4932, country: 'Turkey', label: 'Konya, Turkey' },
  'adana': { lat: 37.0000, lng: 35.3213, country: 'Turkey', label: 'Adana, Turkey' },
  'trabzon': { lat: 41.0015, lng: 39.7178, country: 'Turkey', label: 'Trabzon, Turkey' },
  'gaziantep': { lat: 37.0662, lng: 37.3833, country: 'Turkey', label: 'Gaziantep, Turkey' },
  'kayseri': { lat: 38.7312, lng: 35.4787, country: 'Turkey', label: 'Kayseri, Turkey' },
  'kocaeli': { lat: 40.8533, lng: 29.8815, country: 'Turkey', label: 'Kocaeli, Turkey' },
  'samsun': { lat: 41.2867, lng: 36.3300, country: 'Turkey', label: 'Samsun, Turkey' },
  'mersin': { lat: 36.8121, lng: 34.6415, country: 'Turkey', label: 'Mersin, Turkey' },
  'sakarya': { lat: 40.7569, lng: 30.3781, country: 'Turkey', label: 'Sakarya, Turkey' },
  'denizli': { lat: 37.7765, lng: 29.0864, country: 'Turkey', label: 'Denizli, Turkey' },
  // Global Hubs
  'zurich': { lat: 47.3769, lng: 8.5417, country: 'Switzerland', label: 'Zurich, Switzerland' },
  'stockholm': { lat: 59.3293, lng: 18.0686, country: 'Sweden', label: 'Stockholm, Sweden' },
  'berlin': { lat: 52.5200, lng: 13.4050, country: 'Germany', label: 'Berlin, Germany' },
  'munich': { lat: 48.1351, lng: 11.5820, country: 'Germany', label: 'Munich, Germany' },
  'london': { lat: 51.5072, lng: -0.1276, country: 'United Kingdom', label: 'London, UK' },
  'amsterdam': { lat: 52.3676, lng: 4.9041, country: 'Netherlands', label: 'Amsterdam, Netherlands' },
  'paris': { lat: 48.8566, lng: 2.3522, country: 'France', label: 'Paris, France' },
  'san francisco': { lat: 37.7749, lng: -122.4194, country: 'USA', label: 'San Francisco, USA' },
  'new york': { lat: 40.7128, lng: -74.0060, country: 'USA', label: 'New York, USA' },
  'seattle': { lat: 47.6062, lng: -122.3321, country: 'USA', label: 'Seattle, USA' },
  'toronto': { lat: 43.6532, lng: -79.3832, country: 'Canada', label: 'Toronto, Canada' },
  'dubai': { lat: 25.2048, lng: 55.2708, country: 'UAE', label: 'Dubai, UAE' },
  'tokyo': { lat: 35.6762, lng: 139.6503, country: 'Japan', label: 'Tokyo, Japan' },
  'singapore': { lat: 1.3521, lng: 103.8198, country: 'Singapore', label: 'Singapore' },
  'remote': { lat: 39.9334, lng: 32.8597, country: 'Global / Remote', label: 'Remote (Campus Hub)' }
};

class GeoMapService {
  constructor() {
    this.cache = new Map();
  }

  normalizeKey(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/ç/g, 'c')
      .replace(/ğ/g, 'g')
      .replace(/ı/g, 'i')
      .replace(/İ/g, 'i')
      .replace(/ö/g, 'o')
      .replace(/ş/g, 's')
      .replace(/ü/g, 'u')
      .trim();
  }

  getPublicConfig() {
    const googleMapsKey = (process.env.GOOGLE_MAPS_API_KEY || '').trim();
    const mapboxToken = (process.env.MAPBOX_ACCESS_TOKEN || '').trim();

    return {
      provider: googleMapsKey
        ? 'Google Maps Platform Geocoding API'
        : mapboxToken
          ? 'Mapbox Geocoding & Maps API'
          : 'Built-in Turkey & World City Geocoder + Leaflet/OSM',
      googleMapsConfigured: Boolean(googleMapsKey),
      mapboxConfigured: Boolean(mapboxToken),
      mapboxToken: mapboxToken || null
    };
  }

  /**
   * Geocode a city/location string using Google Maps, Mapbox, or built-in lookup
   * @param {string} location
   */
  async geocodeLocation(location) {
    const query = String(location || '').trim();
    if (!query) return null;

    const key = this.normalizeKey(query);
    if (this.cache.has(key)) {
      return this.cache.get(key);
    }

    const googleMapsKey = (process.env.GOOGLE_MAPS_API_KEY || '').trim();
    const mapboxToken = (process.env.MAPBOX_ACCESS_TOKEN || '').trim();

    // 1. Try Google Maps Geocoding API if key is set
    if (googleMapsKey) {
      try {
        const res = await fetch(
          `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(query)}&key=${encodeURIComponent(googleMapsKey)}`
        );
        const data = await res.json();
        if (data.status === 'OK' && data.results && data.results[0]) {
          const hit = data.results[0];
          const coords = {
            lat: hit.geometry.location.lat,
            lng: hit.geometry.location.lng,
            label: hit.formatted_address || query,
            source: 'google-maps'
          };
          this.cache.set(key, coords);
          return coords;
        }
      } catch (err) {
        console.warn('⚠️ Google Maps geocode fallback:', err.message);
      }
    }

    // 2. Try Mapbox Geocoding API if token is set
    if (mapboxToken) {
      try {
        const res = await fetch(
          `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(query)}.json?limit=1&access_token=${encodeURIComponent(mapboxToken)}`
        );
        const data = await res.json();
        if (data.features && data.features[0]) {
          const hit = data.features[0];
          const coords = {
            lat: hit.center[1],
            lng: hit.center[0],
            label: hit.place_name || query,
            source: 'mapbox'
          };
          this.cache.set(key, coords);
          return coords;
        }
      } catch (err) {
        console.warn('⚠️ Mapbox geocode fallback:', err.message);
      }
    }

    // 3. Built-in Turkey & Global city lookup
    for (const [cityKey, coords] of Object.entries(BUILTIN_CITY_COORDS)) {
      if (key === cityKey || key.includes(cityKey)) {
        const match = { ...coords, source: 'builtin-geocoder' };
        this.cache.set(key, match);
        return match;
      }
    }

    // Default fallback to Istanbul center if unknown city
    const fallback = { lat: 41.0082, lng: 28.9784, label: query, country: 'Unknown', source: 'fallback' };
    this.cache.set(key, fallback);
    return fallback;
  }

  /**
   * Group alumni by city with coordinates and city counts for the Alumni Map
   * @param {Array} alumniList
   */
  async buildAlumniMap(alumniList = []) {
    const cityBuckets = new Map();

    for (const alum of alumniList) {
      const loc = alum.location || 'Istanbul, Turkey';
      const coords = await this.geocodeLocation(loc);
      if (!coords) continue;

      const bucketKey = `${coords.lat.toFixed(2)}_${coords.lng.toFixed(2)}`;
      if (!cityBuckets.has(bucketKey)) {
        cityBuckets.set(bucketKey, {
          location: loc,
          label: coords.label || loc,
          lat: coords.lat,
          lng: coords.lng,
          source: coords.source,
          count: 0,
          mentorCount: 0,
          companies: new Set(),
          members: []
        });
      }

      const bucket = cityBuckets.get(bucketKey);
      bucket.count += 1;
      if (alum.isMentor) bucket.mentorCount += 1;
      if (alum.company) bucket.companies.add(alum.company);
      bucket.members.push({
        id: alum.id,
        name: alum.name,
        company: alum.company,
        role: alum.role,
        department: alum.department,
        graduationYear: alum.graduationYear,
        isMentor: Boolean(alum.isMentor)
      });
    }

    const clusters = Array.from(cityBuckets.values())
      .map((b) => ({
        location: b.location,
        label: b.label,
        lat: b.lat,
        lng: b.lng,
        source: b.source,
        count: b.count,
        mentorCount: b.mentorCount,
        companies: Array.from(b.companies),
        members: b.members
      }))
      .sort((a, b) => b.count - a.count);

    return {
      totalAlumniMapped: alumniList.length,
      totalCities: clusters.length,
      config: this.getPublicConfig(),
      clusters
    };
  }
}

const geoMapService = new GeoMapService();

module.exports = geoMapService;
module.exports.GeoMapService = GeoMapService;
