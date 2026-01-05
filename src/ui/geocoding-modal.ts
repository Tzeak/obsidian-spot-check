import { App, Modal, Setting } from "obsidian";
import { GeocodingResult, geocodeLocation } from "../utils/geocoding";

export interface GeocodingOption extends GeocodingResult {
	displayText: string;
}

export class GeocodingSelectionModal extends Modal {
	result: GeocodingOption | null = null;
	options: GeocodingOption[];
	searchQuery: string;
	resolve: (value: GeocodingOption | null) => void;
	onSearch: ((query: string) => Promise<GeocodingOption[]>) | null = null;
	searchInputEl: HTMLInputElement | null = null;
	resultsContainer: HTMLElement | null = null;
	loading: boolean = false;

	constructor(
		app: App,
		searchQuery: string,
		options: GeocodingOption[],
		onSearch?: (query: string) => Promise<GeocodingOption[]>
	) {
		super(app);
		this.searchQuery = searchQuery;
		this.options = options;
		this.onSearch = onSearch || null;
	}

	onOpen() {
		const { contentEl } = this;
		this.render(contentEl);
	}

	render(contentEl: HTMLElement) {
		contentEl.empty();
		contentEl.createEl("h2", { text: "Select Location" });

		// Editable search query
		const searchContainer = contentEl.createDiv("spot-check-search-container");
		searchContainer.createEl("label", {
			text: "Search:",
			attr: { for: "spot-check-search-input" },
		});
		
		this.searchInputEl = searchContainer.createEl("input", {
			type: "text",
			attr: { id: "spot-check-search-input" },
			cls: "spot-check-search-input",
		});
		this.searchInputEl.value = this.searchQuery;
		this.searchInputEl.placeholder = "Enter location to search...";

		// Search button
		const searchButton = searchContainer.createEl("button", {
			text: this.loading ? "Searching..." : "Search",
			cls: "mod-cta",
		});
		searchButton.disabled = this.loading;
		if (this.searchInputEl) {
			this.searchInputEl.disabled = this.loading;
		}

		// Search handler
		if (this.onSearch) {
			const onSearchFn = this.onSearch; // Capture to avoid null check issues
			const performSearch = async () => {
				const query = this.searchInputEl?.value.trim() || "";
				if (!query || this.loading || !onSearchFn) return;

				// Update UI to show loading state
				this.loading = true;
				searchButton.textContent = "Searching...";
				searchButton.disabled = true;
				if (this.searchInputEl) {
					this.searchInputEl.disabled = true;
				}

				try {
					const newOptions = await onSearchFn(query);
					
					// Reset loading state BEFORE re-rendering
					this.loading = false;
					
					this.options = newOptions;
					this.searchQuery = query;
					// Preserve selection if coordinates match
					const previousResult = this.result;
					this.result = null;
					
					// Re-render with new results (this will create new button/input with correct state)
					const currentContentEl = this.contentEl;
					this.render(currentContentEl);
					
					// Restore selection if coordinates match
					if (previousResult && newOptions.length > 0) {
						const matching = newOptions.find(
							opt => opt.latitude === previousResult.latitude && 
							       opt.longitude === previousResult.longitude
						);
						if (matching) {
							this.result = matching;
						}
					}
				} catch (error) {
					console.error("Search error:", error);
					
					// Reset loading state on error
					this.loading = false;
					
					// Re-render to restore UI state
					const currentContentEl = this.contentEl;
					this.render(currentContentEl);
					
					// Show error message
					const errorMsg = currentContentEl.createEl("p", {
						text: `Search failed: ${error instanceof Error ? error.message : "Unknown error"}`,
						cls: "spot-check-error",
					});
					setTimeout(() => {
						if (errorMsg.parentNode) {
							errorMsg.remove();
						}
					}, 5000);
				}
			};

			searchButton.addEventListener("click", performSearch);
			this.searchInputEl.addEventListener("keydown", (e) => {
				if (e.key === "Enter" && !this.loading) {
					performSearch();
				}
			});
		}

		// Results section
		if (this.options.length === 0) {
			contentEl.createEl("p", {
				text: "No results found. Please try a different search query.",
				cls: "spot-check-no-results",
			});
			
			// Still show buttons even with no results
			this.renderButtons(contentEl);
			return;
		}

		// Create results list
		this.resultsContainer = contentEl.createDiv("spot-check-results");

		if (!this.resultsContainer) return;

		for (let i = 0; i < this.options.length; i++) {
			const option = this.options[i];
			if (!option) continue;
			
			const resultDiv = this.resultsContainer.createDiv("spot-check-result-item");

			// Radio button
			const radio = resultDiv.createEl("input", {
				type: "radio",
				attr: { name: "geocoding-option", value: String(i) },
			});

			// Result details
			const detailsDiv = resultDiv.createDiv("spot-check-result-details");
			detailsDiv.createEl("div", {
				text: option.displayText || option.address,
				cls: "spot-check-result-title",
			});
			detailsDiv.createEl("div", {
				text: `Coordinates: ${option.latitude}, ${option.longitude}`,
				cls: "spot-check-result-coords",
			});

			// Click handler
			radio.addEventListener("change", () => {
				this.result = option;
			});

			// Select first option by default if no selection
			if (i === 0 && !this.result) {
				radio.checked = true;
				this.result = option;
			} else if (this.result && 
			           this.result.latitude === option.latitude && 
			           this.result.longitude === option.longitude) {
				// Restore previous selection if available (match by coordinates)
				radio.checked = true;
			}
		}

		// Buttons
		this.renderButtons(contentEl);
	}

	renderButtons(contentEl: HTMLElement) {
		const buttonContainer = contentEl.createDiv("spot-check-buttons");
		const confirmButton = buttonContainer.createEl("button", {
			text: "Confirm",
			cls: "mod-cta",
		});
		const cancelButton = buttonContainer.createEl("button", {
			text: "Cancel",
		});

		confirmButton.addEventListener("click", () => {
			this.close();
			if (this.resolve) {
				this.resolve(this.result || null);
			}
		});

		cancelButton.addEventListener("click", () => {
			this.close();
			if (this.resolve) {
				this.resolve(null);
			}
		});
	}

	onClose() {
		const { contentEl } = this;
		contentEl.empty();
		if (this.resolve && !this.result) {
			this.resolve(null);
		}
	}

	static async show(
		app: App,
		searchQuery: string,
		options: GeocodingOption[],
		onSearch?: (query: string) => Promise<GeocodingOption[]>
	): Promise<GeocodingOption | null> {
		return new Promise((resolve) => {
			const modal = new GeocodingSelectionModal(app, searchQuery, options, onSearch);
			modal.resolve = resolve;
			modal.open();
		});
	}
}

