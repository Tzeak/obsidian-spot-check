import { App, Editor, MarkdownView, Notice, TFile } from "obsidian";
import { SpotCheckSettings } from "../settings";
import {
	geocodeLocation,
	geocodeLocationCustom,
	GeocodingResult,
} from "../utils/geocoding";
import {
	GeocodingSelectionModal,
	GeocodingOption,
} from "../ui/geocoding-modal";
import {
	parseFrontmatter,
	updateFrontmatter,
	hasCoordinates,
	hasAddress,
	FrontmatterData,
} from "../utils/frontmatter";
import { generateSummaryFromBacklinks } from "../utils/llm";
import {
	findSocialLinks,
	extractLinksFromNominatim,
	categorizeUrl,
} from "../utils/socials";

export async function performSpotCheck(
	app: App,
	settings: SpotCheckSettings,
	editor?: Editor,
	view?: MarkdownView
): Promise<void> {
	const activeView = view || app.workspace.getActiveViewOfType(MarkdownView);
	if (!activeView) {
		new Notice("Please open a note to perform spot check");
		return;
	}

	const file = activeView.file;
	if (!file) {
		new Notice("No file found");
		return;
	}

	const content = await app.vault.read(file);

	// Parse frontmatter
	const { frontmatter, body } = parseFrontmatter(content);

	// Debug logging
	console.log("Spot Check Debug:", {
		file: file.name,
		hasFrontmatter: !!frontmatter,
		frontmatterKeys: frontmatter ? Object.keys(frontmatter) : [],
		location: frontmatter?.location,
	});

	const location = frontmatter?.location as string | undefined;

	if (!location) {
		new Notice(
			`No location found in frontmatter. Found keys: ${
				frontmatter ? Object.keys(frontmatter).join(", ") : "none"
			}`
		);
		return;
	}

	// Use file title (basename) combined with location for more accurate geocoding
	const fileTitle = file.basename;
	const combinedQuery = `${fileTitle}, ${location}`;

	new Notice(`Looking up location: ${combinedQuery}...`);

	// Geocode location - get multiple results for user selection
	let geocodingResults: GeocodingResult[] = [];
	let searchQuery = combinedQuery;

	if (settings.geocodingService === "nominatim") {
		// Try combined query first (more specific)
		geocodingResults = await geocodeLocation(combinedQuery, 10);
		// If that fails, try location only as fallback
		if (geocodingResults.length === 0) {
			new Notice(`Trying fallback search for: ${location}...`);
			geocodingResults = await geocodeLocation(location, 10);
			searchQuery = location;
		}
	} else if (
		settings.geocodingService === "custom" &&
		settings.customGeocodingUrl
	) {
		// Custom service - for now, just use first result (can be enhanced later)
		const result = await geocodeLocationCustom(
			combinedQuery,
			settings.customGeocodingUrl
		);
		if (result) {
			geocodingResults = [result];
		} else {
			const fallbackResult = await geocodeLocationCustom(
				location,
				settings.customGeocodingUrl
			);
			if (fallbackResult) {
				geocodingResults = [fallbackResult];
				searchQuery = location;
			}
		}
	}

	if (geocodingResults.length === 0) {
		new Notice(
			`Could not find coordinates for: ${combinedQuery} or ${location}`
		);
		return;
	}

	// Show selection modal - always show for Nominatim, allow editing search query
	let geocodingResult: GeocodingResult | null = null;

	if (settings.geocodingService === "nominatim") {
		// Create search function for the modal
		const performSearch = async (
			query: string
		): Promise<GeocodingOption[]> => {
			const results = await geocodeLocation(query, 10);
			return results.map((result) => ({
				...result,
				displayText: result.displayName || result.address,
			}));
		};

		const options: GeocodingOption[] = geocodingResults.map((result) => ({
			...result,
			displayText: result.displayName || result.address,
		}));

		geocodingResult = await GeocodingSelectionModal.show(
			app,
			searchQuery,
			options,
			performSearch
		);
	} else if (geocodingResults.length === 1) {
		// Custom service with single result - use it directly
		geocodingResult = geocodingResults[0] || null;
	}

	if (!geocodingResult) {
		new Notice("Location selection cancelled");
		return;
	}

	// Prepare updates
	const updates: Partial<FrontmatterData> = {};

	// Add coordinates if missing
	if (!hasCoordinates(frontmatter)) {
		updates.coordinates = [
			geocodingResult.latitude,
			geocodingResult.longitude,
		];
	}

	// Add address if missing
	if (!hasAddress(frontmatter)) {
		updates.address = geocodingResult.address;
	}

	// Find and add social/website links
	const existingSocials = (frontmatter?.socials as string[]) || [];
	const foundLinks: Array<{ url: string; description?: string }> = [];

	// First, try to extract links from Nominatim result if available
	if (geocodingResult.rawResult) {
		const nominatimLinks = extractLinksFromNominatim(
			geocodingResult.rawResult
		);
		// Convert to LinkWithDescription format
		foundLinks.push(...nominatimLinks.map((url) => ({ url })));
	}

	// If no links found from Nominatim, search for them
	if (foundLinks.length === 0) {
		new Notice("Searching for website and social links...");
		const searchedLinks = await findSocialLinks(fileTitle, location);
		foundLinks.push(...searchedLinks);
	}

	// Categorize links into instagram, yelp, website, and socials
	if (foundLinks.length > 0) {
		let instagramUrl: string | null = null;
		let yelpUrl: string | null = null;
		let websiteUrl: string | null = null;
		const otherSocials: string[] = [...existingSocials];

		for (const link of foundLinks) {
			if (!link || !link.url || link.url.trim().length === 0) continue;

			const categorized = categorizeUrl(link.url);

			// Only set if not already set in frontmatter
			if (categorized.type === "instagram" && !frontmatter?.instagram) {
				instagramUrl = categorized.url;
			} else if (categorized.type === "yelp" && !frontmatter?.yelp) {
				yelpUrl = categorized.url;
			} else if (
				categorized.type === "website" &&
				!frontmatter?.website
			) {
				websiteUrl = categorized.url;
			} else if (categorized.type === "social") {
				// Add to socials if not already present
				if (!otherSocials.includes(categorized.url)) {
					otherSocials.push(categorized.url);
				}
			}
		}

		// Update frontmatter with categorized links
		if (instagramUrl) {
			updates.instagram = instagramUrl;
		}
		if (yelpUrl) {
			updates.yelp = yelpUrl;
		}
		if (websiteUrl) {
			updates.website = websiteUrl;
		}
		// Remove empty strings and invalid entries from socials
		const filteredSocials = otherSocials.filter(
			(s) =>
				s &&
				typeof s === "string" &&
				s.trim().length > 0 &&
				s.trim() !== "[" &&
				s.trim() !== '"' &&
				s.trim() !== "]" &&
				s.trim() !== '\\"' &&
				(s.startsWith("http://") || s.startsWith("https://"))
		);
		if (filteredSocials.length > 0) {
			updates.socials = filteredSocials;
		}
	}

	// Generate LLM summary if enabled
	let summaryUpdate: string | null = null;
	if (settings.enableLLMSummary && settings.openaiApiKey) {
		// Collect descriptions from found links for LLM context
		const linkDescriptions = foundLinks
			.filter(
				(link) => link.description && link.description.trim().length > 0
			)
			.map((link) => ({ url: link.url, description: link.description }));

		const llmResult = await generateSummaryFromBacklinks(
			app,
			file,
			settings.openaiApiKey,
			linkDescriptions
		);

		if (llmResult.summary && !llmResult.error) {
			summaryUpdate = llmResult.summary;
		} else if (llmResult.error) {
			// Only show "no linked mentions" if we also don't have venue descriptions
			const hasVenueDescriptions = linkDescriptions.length > 0;

			if (
				(llmResult.error === "No backlinks found" ||
					llmResult.error === "No context found in backlinks") &&
				!hasVenueDescriptions
			) {
				new Notice(
					"No linked mentions found. Skipping LLM summary generation."
				);
			} else if (llmResult.error && !hasVenueDescriptions) {
				// Only show error if we don't have venue descriptions to fall back on
				new Notice(`LLM summary generation failed: ${llmResult.error}`);
				console.warn("LLM summary generation failed:", llmResult.error);
			} else {
				// If we have venue descriptions, the error might be minor - log but don't show notice
				console.warn(
					"LLM summary generation issue (but venue descriptions available):",
					llmResult.error
				);
			}
		}
	}

	// Update the file
	let updatedContent = updateFrontmatter(content, updates);

	// Add or update summary in body if LLM summary was generated
	if (summaryUpdate) {
		// Format summary as abstract callout (matching Spot Template format)
		// Split summary into lines and prefix each with "> "
		const summaryLines = summaryUpdate
			.split("\n")
			.map((line) => `> ${line.trim()}`)
			.filter((line) => line !== ">");
		const summaryBlock = `> [!abstract]- A Summary from Sam\n${summaryLines.join(
			"\n"
		)}`;

		// Check if summary block already exists (multiline regex)
		const summaryRegex =
			/> \[!abstract\]- A Summary from Sam\s*\n(?:> .*\n?)*/;

		if (summaryRegex.test(updatedContent)) {
			// Replace existing summary
			updatedContent = updatedContent.replace(summaryRegex, summaryBlock);
		} else {
			// Add summary at the beginning of body (after frontmatter)
			const frontmatterMatch = updatedContent.match(
				/^---\s*\n[\s\S]*?\n---\s*\n/
			);
			if (frontmatterMatch) {
				updatedContent = updatedContent.replace(
					/(---\s*\n[\s\S]*?\n---\s*\n)/,
					`$1${summaryBlock}\n\n`
				);
			} else {
				updatedContent = `${summaryBlock}\n\n${updatedContent}`;
			}
		}
	}

	// Write updated content
	await app.vault.modify(file, updatedContent);

	// Show success message
	const updatesList: string[] = [];
	if (updates.coordinates) updatesList.push("coordinates");
	if (updates.address) updatesList.push("address");
	if (updates.instagram) updatesList.push("Instagram");
	if (updates.yelp) updatesList.push("Yelp");
	if (updates.website) updatesList.push("website");
	if (updates.socials) updatesList.push("social links");
	if (summaryUpdate) updatesList.push("summary");

	new Notice(`Spot check complete! Added: ${updatesList.join(", ")}`);
}
