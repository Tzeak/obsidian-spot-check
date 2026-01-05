import { request, RequestUrlParam } from "obsidian";

/**
 * Extract plain URL from markdown link or return as-is
 */
export function extractPlainUrl(url: string): string {
	if (!url) return "";

	// Clean up the URL
	let cleanUrl = url.trim();
	
	// If it's already a markdown link, extract the URL
	const markdownLinkMatch = cleanUrl.match(/\[([^\]]+)\]\(([^)]+)\)/);
	if (markdownLinkMatch && markdownLinkMatch[2]) {
		cleanUrl = markdownLinkMatch[2];
	}

	return cleanUrl;
}

/**
 * Categorize a URL into instagram, yelp, website, or socials
 */
export function categorizeUrl(url: string): { type: "instagram" | "yelp" | "website" | "social"; url: string } {
	const plainUrl = extractPlainUrl(url);
	const urlLower = plainUrl.toLowerCase();

	if (urlLower.includes("instagram.com") || urlLower.includes("instagr.am")) {
		return { type: "instagram", url: plainUrl };
	} else if (urlLower.includes("yelp.com")) {
		return { type: "yelp", url: plainUrl };
	} else if (
		urlLower.includes("facebook.com") ||
		urlLower.includes("twitter.com") ||
		urlLower.includes("x.com") ||
		urlLower.includes("tiktok.com") ||
		urlLower.includes("tripadvisor.com") ||
		urlLower.includes("foursquare.com")
	) {
		return { type: "social", url: plainUrl };
	} else {
		// Assume it's a website
		return { type: "website", url: plainUrl };
	}
}

export interface LinkWithDescription {
	url: string;
	description?: string;
}

/**
 * Find website and social media links for a place
 */
export async function findSocialLinks(
	placeName: string,
	location: string
): Promise<LinkWithDescription[]> {
	const links: LinkWithDescription[] = [];
	const searchQuery = `${placeName} ${location}`;

	console.log("🔍 Searching for social links:", { placeName, location, searchQuery });

	try {
		const foundUrls = new Map<string, LinkWithDescription>();

		// Use DuckDuckGo HTML search to find the place
		console.log("🔎 Searching DuckDuckGo for:", searchQuery);
		const encodedQuery = encodeURIComponent(searchQuery);
		const searchUrl = `https://html.duckduckgo.com/html/?q=${encodedQuery}`;

		const requestParams: RequestUrlParam = {
			url: searchUrl,
			method: "GET",
			headers: {
				"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36",
			},
		};

		console.log("📡 Making request to:", searchUrl);
		const html = await request(requestParams);
		console.log("📥 Received HTML response, length:", html.length);

		// Extract major result links from DuckDuckGo with their descriptions
		// DuckDuckGo results are in various formats, look for main result links
		const allUrls: Array<{ url: string; priority: number; description?: string }> = [];
		
		// Extract result blocks - DuckDuckGo results are typically in result containers
		// Look for result snippets that contain links and descriptions
		const resultBlocks = html.match(/<div[^>]*class="[^"]*result[^"]*"[^>]*>[\s\S]*?<\/div>/gi) || [];
		console.log(`📄 Found ${resultBlocks.length} result blocks in HTML`);

		// Pattern 1: Look for result links in <a> tags with class containing "result" or "web-result"
		// Pattern 2: Look for links in result containers
		// Pattern 3: General href extraction but filter for result-like patterns
		
		// Extract links and descriptions from result blocks
		let totalUrlsFound = 0;
		let filteredUrls = 0;

		for (const block of resultBlocks) {
			// Extract URL from the result block
			const hrefMatch = block.match(/href=["']([^"']+)["']/i);
			if (!hrefMatch || !hrefMatch[1]) continue;
			
			let url = hrefMatch[1];
			totalUrlsFound++;
			
			// Skip relative URLs and DuckDuckGo internal links
			if (!url.startsWith("http://") && !url.startsWith("https://")) {
				continue;
			}
			if (url.includes("duckduckgo.com") || url.includes("duck.com") || url.includes("duckduckgo.com/y.js")) {
				continue;
			}

			// Decode HTML entities
			url = url.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
			
			// Clean and normalize URL
			try {
				const urlObj = new URL(url);
				
				// Remove common tracking parameters
				const paramsToRemove = ['utm_', 'ref', 'source', 'campaign', 'rut', 'fbclid', 'gclid', 'uddg', 'ia'];
				paramsToRemove.forEach(param => {
					urlObj.searchParams.forEach((value, key) => {
						if (key.toLowerCase().includes(param.toLowerCase())) {
							urlObj.searchParams.delete(key);
						}
					});
				});
				url = urlObj.toString();
			} catch (e) {
				// If URL parsing fails, skip this URL
				continue;
			}

			// Clean up the URL
			url = url.trim();
			
			// Remove trailing punctuation
			url = url.replace(/[.,;:!?)\]}>]+$/, "");

			// Check if it's a relevant URL
			const isRelevant = isRelevantUrl(url, placeName);
			if (!isRelevant) {
				filteredUrls++;
				// Log some filtered URLs for debugging (limit to first 5)
				if (filteredUrls <= 5) {
					console.log(`  ✗ Filtered out: ${url.substring(0, 80)}...`);
				}
				continue;
			}

			// Extract description from the result block
			// Look for description text in various formats
			let description = "";
			const descPatterns = [
				/<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([^<]+)<\/a>/i,
				/<div[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([^<]+)<\/div>/i,
				/<span[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([^<]+)<\/span>/i,
				/<p[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([^<]+)<\/p>/i,
			];

			for (const pattern of descPatterns) {
				const descMatch = block.match(pattern);
				if (descMatch && descMatch[1]) {
					description = descMatch[1]
						.replace(/&amp;/g, "&")
						.replace(/&quot;/g, '"')
						.replace(/&#39;/g, "'")
						.replace(/&lt;/g, "<")
						.replace(/&gt;/g, ">")
						.trim();
					if (description.length > 0) break;
				}
			}

			// If no description found with patterns, try to extract any text content
			if (!description || description.length === 0) {
				// Remove HTML tags and get text content
				const textContent = block.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
				// Take first 200 characters as description
				description = textContent.substring(0, 200);
			}

			// Calculate priority: Instagram and Yelp get highest priority
			let priority = 0;
			const urlLower = url.toLowerCase();
			if (urlLower.includes("instagram.com") || urlLower.includes("instagr.am")) {
				priority = 100; // Highest priority
			} else if (urlLower.includes("yelp.com")) {
				priority = 90; // Very high priority
			} else if (urlLower.includes("facebook.com") || urlLower.includes("twitter.com") || urlLower.includes("x.com")) {
				priority = 80; // High priority for social media
			} else if (urlLower.includes("tripadvisor.com") || urlLower.includes("foursquare.com")) {
				priority = 70; // Medium-high priority
			} else if (urlLower.includes(placeName.toLowerCase().replace(/[^a-z0-9]/g, ""))) {
				priority = 60; // Medium priority for business websites
			} else {
				priority = 50; // Lower priority for other relevant sites
			}

			allUrls.push({ url, priority, description: description || undefined });
			console.log(`  ✓ Found relevant URL (priority ${priority}): ${url}${description ? ` - ${description.substring(0, 50)}...` : ""}`);
		}

		console.log(`📊 URL extraction stats: ${totalUrlsFound} total URLs found, ${filteredUrls} filtered, ${allUrls.length} relevant`);

		// Sort by priority (highest first)
		allUrls.sort((a, b) => b.priority - a.priority);
		
		// Remove duplicates by URL (case-insensitive)
		const seenUrls = new Set<string>();
		const uniqueUrls: LinkWithDescription[] = [];
		for (const item of allUrls) {
			const urlLower = item.url.toLowerCase();
			if (!seenUrls.has(urlLower)) {
				seenUrls.add(urlLower);
				uniqueUrls.push({
					url: item.url,
					description: item.description,
				});
			}
		}

		console.log(`✅ Found ${uniqueUrls.length} relevant URLs (prioritized)`);
		return uniqueUrls.slice(0, 10); // Limit to 10 links, already sorted by priority
	} catch (error) {
		console.error("❌ Error finding social links:", error);
		return [];
	}
}

/**
 * Check if a URL is relevant (website or social media)
 */
function isRelevantUrl(url: string, placeName: string): boolean {
	if (!url || url.length < 10) return false;

	// Must be a valid URL format
	if (!url.match(/^https?:\/\//)) return false;

	const urlLower = url.toLowerCase();

	// Filter out HTML/XML DTDs, schemas, and technical URLs
	const excludedPatterns = [
		"w3.org",
		"schema.org",
		"dtd",
		"xmlns",
		"xhtml",
		"rdf",
		"owl",
		"xsd",
		"w3c",
		"validator",
		"validator.w3.org",
		"jigsaw.w3.org",
	];

	for (const pattern of excludedPatterns) {
		if (urlLower.includes(pattern)) {
			return false;
		}
	}

	// Filter out search engines, ads, and irrelevant domains
	const excludedDomains = [
		"duckduckgo.com",
		"google.com",
		"bing.com",
		"yahoo.com",
		"facebook.com/ads",
		"googleadservices.com",
		"doubleclick.net",
		"googlesyndication.com",
		"amazon-adsystem.com",
		"adservice.google",
		"advertising.com",
	];

	for (const excluded of excludedDomains) {
		if (urlLower.includes(excluded)) return false;
	}

	// Filter out URLs with suspicious tracking parameters in the domain (but allow in query params)
	// Only filter if the tracking is in the path/domain itself
	if (urlLower.match(/[%&]rut=/)) {
		return false;
	}

	// Prefer social media and common business domains
	const preferredDomains = [
		"instagram.com",
		"facebook.com",
		"twitter.com",
		"x.com",
		"tiktok.com",
		"yelp.com",
		"tripadvisor.com",
		"foursquare.com",
		"opentable.com",
		"resy.com",
	];

	// Check if it's a preferred domain
	const isPreferredDomain = preferredDomains.some(domain => {
		const domainPattern = new RegExp(`(^|\\/|\\\\.)${domain.replace(/\./g, "\\.")}($|\\/)`, "i");
		return domainPattern.test(urlLower);
	});

	if (isPreferredDomain) {
		return true;
	}

	// Check if it contains the place name (for business websites)
	const placeNameLower = placeName.toLowerCase().replace(/[^a-z0-9]/g, "");
	const urlWithoutProtocolMatch = urlLower.match(/^https?:\/\/(?:www\.)?([^\/]+)/);
	
	if (urlWithoutProtocolMatch && urlWithoutProtocolMatch[1]) {
		const urlWithoutProtocol = urlWithoutProtocolMatch[1];
		
		// Must be a reasonable domain match (not just a substring)
		if (placeNameLower.length >= 3 && urlWithoutProtocol.includes(placeNameLower)) {
			// Additional check: domain should end with common TLDs
			if (/\.(com|net|org|co|io|app|dev|me|us|ca|uk)$/.test(urlWithoutProtocol)) {
				return true;
			}
		}
	}

	// More lenient: accept any .com, .net, .org domain that looks like a business site
	// (not a search engine, not technical)
	const domainMatch = urlLower.match(/^https?:\/\/(?:www\.)?([a-z0-9-]+\.(com|net|org|co|io|app|me|us|ca|uk))($|\/)/);
	if (domainMatch && domainMatch[1]) {
		const domain = domainMatch[1];
		const domainParts = domain.split(".");
		// Accept if it's a reasonable-looking domain (at least 3 characters before TLD)
		if (domainParts[0] && domainParts[0].length >= 3) {
			return true;
		}
	}

	return false;
}

/**
 * Check if a URL exists (simple HEAD request)
 */
async function checkUrlExists(url: string): Promise<boolean> {
	try {
		const requestParams: RequestUrlParam = {
			url: url,
			method: "HEAD",
			headers: {
				"User-Agent": "Mozilla/5.0 (compatible; Obsidian-Spot-Check-Plugin/1.0.0)",
			},
		};

		await request(requestParams);
		return true;
	} catch (error) {
		return false;
	}
}

/**
 * Extract website/social links from Nominatim result if available
 */
export function extractLinksFromNominatim(result: any): string[] {
	const links: string[] = [];

	// Nominatim sometimes includes website, url, or contact:website fields
	if (result.website) {
		links.push(result.website);
	}
	if (result.url && result.url !== result.website) {
		links.push(result.url);
	}
	if (result["contact:website"] && result["contact:website"] !== result.website) {
		links.push(result["contact:website"]);
	}
	if (result["contact:facebook"]) {
		links.push(result["contact:facebook"]);
	}
	if (result["contact:instagram"]) {
		links.push(result["contact:instagram"]);
	}
	if (result["contact:twitter"]) {
		links.push(result["contact:twitter"]);
	}

	return links;
}



