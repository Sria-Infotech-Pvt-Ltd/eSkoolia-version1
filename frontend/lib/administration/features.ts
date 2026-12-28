/**
 * Administration module feature switches.
 *
 * DOCUMENTS_STUDIO_ENABLED - the Documents Studio page (/administration/documents:
 * ID Card and Certificate design templates, Generate & Print). While off, the
 * Administration sub-nav still shows the "Documents Studio" tab, but the page renders
 * a "Coming Soon" placeholder and none of the ID Card / Certificate panels are
 * mounted, so they make no API calls. The legacy URLs (/administration/id-card,
 * /certificate, /generate-id-card, /generate-certificate) already redirect to
 * /administration/documents, so they land on the same placeholder.
 *
 * Nothing was removed: the panels, backend APIs, models, routes, templates and saved
 * data are untouched. Set this back to true to restore the full Documents Studio.
 */
export const DOCUMENTS_STUDIO_ENABLED = false;
