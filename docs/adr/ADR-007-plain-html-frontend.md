# ADR-007: Plain HTML pages served by the API instead of a React SPA

| Field | Content |
|---|---|
| **ADR number and title** | ADR-007: Plain HTML pages served by the API instead of a React SPA |
| **Status** | Accepted. Supersedes the **web client part** of ADR-001 ("Use a React SPA"). The backend part of ADR-001 (layered modular monolith + worker) is unchanged. |
| **Date and deciders** | 2026-11-30; Mohammed Yasser, Kareem Mohammed |
| **Context** | The prototype must be built and explained by two people in about 12 days, and run with one command (C-T4). The client has no business rules: it shows the student's ticket and gives the employee one button. QA-05 needs a clear, phone-friendly page, not a rich application. A React SPA adds a build tool, a bundle, a dev server and a second package to keep in step with the API. |
| **Alternatives considered** | **(a) Plain HTML + one small vanilla JavaScript file, served by the API from `api/public/` (chosen).** No build step; every line can be read in the browser; nothing extra to start. Con: no components or client-side routing; would not scale to many screens. <br><br> **(b) React SPA (ADR-001).** Components, ecosystem, typed client. Con: build tooling, larger download on phones, more to explain in the presentation, no benefit for three small screens. <br><br> **(c) Server-rendered templates (e.g. a template engine in Fastify).** No client JavaScript framework. Con: the status still has to refresh without reloading, so client JavaScript is needed anyway. |
| **Decision** | Three pages (`login.html`, `student.html`, `employee.html`), one stylesheet and one script (`app.js`) in `api/public/`, served by `@fastify/static`. All rules stay on the server; the script only calls the REST API and shows the answers. |
| **Rationale** | Smallest thing that meets the requirements; keeps the API the single place for business rules (ADR-001's main point); no build step means `docker compose up` is enough. |
| **Consequences** | **Positive:** nothing to build; pages load fast on phones; the whole client is 472 lines (261 of them JavaScript in `app.js`). <br><br> **Negative / risks:** adding many more screens (manager statistics, FR-12) would make a framework worthwhile; the API serves static files itself, which a production setup would hand to a web server or CDN. |
