# Project maintenance

- Read the project knowledge base before changing the extension. Update the relevant implementation, diagnostics, validation and change history sections.
- Validate code changes and include the matching Cocos and MCP runtime files. Keep machine-specific deployment settings and local backups outside this repository.
- Use synthetic data in fixtures and documentation. Keep project assets, credentials and private design links out of commits.
- Before testing with Creator, back up the target extension and fully restart Creator after installation. Do not change project data during distribution checks.
- Resize ordinary referenced Prefab instances through root Scale using instance/main-component multipliers. Preserve the Popup-prefix width/height adaptation rule.

See [the knowledge base](./FIGMA_IMPORTER_KNOWLEDGE_BASE.md) and [the developer guide](./README.md).
