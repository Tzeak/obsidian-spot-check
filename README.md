# Obsidian Spot Check Plugin

A plugin for Obsidian that automatically looks up location details and enriches your spot notes with coordinates, addresses, and tags.

## Features

-   **Location Lookup**: Automatically geocodes locations from your note's frontmatter using Nominatim (OpenStreetMap) or a custom geocoding service
-   **Smart Tagging**: Suggests tags based on your Spot Template and location
-   **LLM Summaries**: Optionally generates summaries from backlinks using OpenAI (requires API key)
-   **Non-destructive**: Only adds missing information - won't overwrite existing coordinates, addresses, or tags

## How to Use

1. Create a note with a `location` field in the frontmatter:

    ```yaml
    ---
    location: Greenpoint, Brooklyn, New York
    tags: []
    ---
    ```

2. Run the command **"Spot check: Look up location details"** from the command palette (Cmd/Ctrl+P)

3. The plugin will:
    - Look up coordinates and address for the location
    - Suggest appropriate tags based on your Spot Template
    - Optionally generate a summary from backlinks (if LLM is enabled)

## Configuration

Go to **Settings → Spot Check** to configure:

-   **OpenAI API Key**: Optional. Required for LLM summary generation
-   **Enable LLM Summary**: Toggle to enable/disable summary generation
-   **Spot Template Path**: Path to your Spot Template note (default: "Spot Template")
-   **Geocoding Service**: Choose between Nominatim (free) or a custom service URL

## Manually installing the plugin

-   Copy over `main.js`, `styles.css`, `manifest.json` to your vault `VaultFolder/.obsidian/plugins/your-plugin-id/` after running `npm run build`
