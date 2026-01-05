import { request, RequestUrlParam } from "obsidian";

export interface GeocodingResult {
	latitude: string;
	longitude: string;
	address: string;
	displayName?: string;
	rawResult?: any; // Store raw Nominatim result for extracting additional data
}

/**
 * Geocode a location using Nominatim (OpenStreetMap)
 * Returns multiple results for user selection
 * Uses Obsidian's request API to avoid CORS issues
 */
export async function geocodeLocation(
	location: string,
	limit: number = 10
): Promise<GeocodingResult[]> {
	if (!location || location.trim().length === 0) {
		return [];
	}

	try {
		const encodedLocation = encodeURIComponent(location.trim());
		const url = `https://nominatim.openstreetmap.org/search?q=${encodedLocation}&format=json&limit=${limit}`;
		
		const requestParams: RequestUrlParam = {
			url: url,
			method: "GET",
			headers: {
				"User-Agent": "Obsidian-Spot-Check-Plugin/1.0.0",
			},
		};

		const response = await request(requestParams);
		const data = JSON.parse(response);
		
		if (!Array.isArray(data) || data.length === 0) {
			return [];
		}

		return data.map((result: any) => ({
			latitude: result.lat,
			longitude: result.lon,
			address: result.display_name || location,
			displayName: result.display_name,
			rawResult: result, // Store raw result for extracting website/social links
		}));
	} catch (error) {
		console.error("Geocoding error:", error);
		return [];
	}
}

/**
 * Geocode using a custom service
 * Uses Obsidian's request API to avoid CORS issues
 * Returns single result (custom services may not support multiple results)
 */
export async function geocodeLocationCustom(
	location: string,
	apiUrl: string
): Promise<GeocodingResult | null> {
	if (!location || location.trim().length === 0 || !apiUrl) {
		return null;
	}

	try {
		const encodedLocation = encodeURIComponent(location.trim());
		const url = `${apiUrl}?q=${encodedLocation}`;
		
		const requestParams: RequestUrlParam = {
			url: url,
			method: "GET",
		};

		const response = await request(requestParams);
		const data = JSON.parse(response);
		
		// Expect format: { latitude, longitude, address, displayName? }
		// Or array of results
		if (Array.isArray(data) && data.length > 0) {
			const result = data[0];
			if (result.latitude && result.longitude) {
				return {
					latitude: String(result.latitude),
					longitude: String(result.longitude),
					address: result.address || location,
					displayName: result.displayName,
				};
			}
		} else if (data.latitude && data.longitude) {
			return {
				latitude: String(data.latitude),
				longitude: String(data.longitude),
				address: data.address || location,
				displayName: data.displayName,
			};
		}

		return null;
	} catch (error) {
		console.error("Custom geocoding error:", error);
		return null;
	}
}

