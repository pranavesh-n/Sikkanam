# Sikkanam

Sikkanam (meaning economy or frugality in Tamil) is a transparent travel budgeting and itinerary planning web application for travelers exploring Tamil Nadu.

Rather than displaying unexplained static estimates, Sikkanam breaks down every component of a trip budget — round-trip transport, lodging, food, local transit, and weather risk — so travelers can verify how each cost is derived.

## Features

- **AI Trip Planning & Live Grounding:** Powered by Groq (`openai/gpt-oss-120b`, `openai/gpt-oss-20b`) with Google Gemini fallback, grounded via ScrapeGraph AI MCP and Firecrawl integrations for current transit fares, TTDC room tariffs, and attraction entry fees.
- **Fast Plan Generation:** Curated lodging fallbacks, in-memory narrative caching, and short abort timeouts on external geolocation calls keep `/api/generatePlan` responsive.
- **Honest Budget Feasibility Checks:** Explicitly flags trips as `Consider Increasing Budget` when estimated costs exceed the entered budget, with per-person shortfall guidance.
- **Round-Trip Fare Breakdown & Timetables:** Calculates outward and return estimates using IRCTC sleeper and TNSTC/SETC per-km benchmarks alongside official express train timetables (e.g., Nilgiri Express #12671, Pandian Express #12637, Rameswaram Sethu SF #22661, Vaigai Express #12635).
- **100-Destination Catalog:** Searchable catalog across Tamil Nadu (including 21 heritage destinations) with terrain-aware multi-destination spatial circuits.
- **Lodging & Food Benchmarks:** Cost ranges calibrated to official TTDC Hotel Tamil Nadu tariffs, budget lodges, and local mess rates (breakfast, lunch, dinner, snacks).
- **Weather & Rain Risk:** Hourly forecasts from Open-Meteo (ECMWF IFS model) covering temperature, feels-like, wind speed, UV index, sunrise/sunset, and likely precipitation windows.
- **Saved Trips, Wishlist & Auth:** First-party Google OAuth with PKCE, JWT session cookies, Firebase/Firestore integration, Supabase support, MongoDB persistence, and PWA install support.
- **API Hardening:** Input validation, role-spoofing protection, payload size caps, rate limiting, and output sanitization on chat endpoints, plus strict security headers in `vercel.json`.

## Tech Stack

| Layer | Technologies |
| --- | --- |
| Frontend | React 18, TypeScript, Vite 8, Tailwind CSS, Radix UI, Lucide Icons, Sonner |
| Generative UI | OpenUI (`@openuidev/lang-core`, `@openuidev/react-lang`, `@openuidev/react-ui`) |
| Maps & Weather | Leaflet, React-Leaflet, OpenStreetMap, OSRM, Open-Meteo (ECMWF) |
| Backend | Vercel Serverless Functions (Node.js) |
| AI & Grounding | Groq, Google Gemini, ScrapeGraph AI MCP, Firecrawl |
| Auth & Data | Google OAuth (PKCE), JWT, MongoDB (Mongoose), Firebase, Supabase |
| Testing | Vitest, Playwright, TestSprite |

## Project Structure

```text
api/            Vercel serverless endpoints (auth, chat, generatePlan, trips, wishlist, feedback, health)
public/         Static assets and PWA manifest/service worker
src/
  components/   Shared UI and feature components
  context/      Auth and application state providers
  data/         Destination and reference data
  hooks/        Custom React hooks
  pages/        Route views (Home, Explore, TripPlanner, AIPlanner, Maps, SavedTrips, Wishlist, Profile, etc.)
  services/     Client API services
  test/         Vitest unit/integration tests
supabase/       Supabase configuration and edge functions
tests/          Playwright end-to-end tests
```

## Getting Started

### Prerequisites

- Node.js 26.x (configured in `.nvmrc` and `package.json`)
- npm

### Installation

```bash
git clone https://github.com/pranavesh-n/sikkanam.git
cd sikkanam
npm install
```

### Environment Variables

Create a `.env` file in the project root with the required credentials for your environment:

```env
# AI Providers
GROQ_API_KEY=
GEMINI_API_KEY=

# Optional Live Grounding
SCRAPEGRAPH_API_KEY=
SCRAPEGRAPH_API_URL=
FIRECRAWL_API_KEY=
FIRECRAWL_API_URL=

# Database & Auth
MONGODB_URI=
JWT_SECRET=
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_OAUTH_REDIRECT_URI=

# Firebase (Server & Client)
FIREBASE_PROJECT_ID=
FIREBASE_CLIENT_EMAIL=
FIREBASE_PRIVATE_KEY=
VITE_FIREBASE_API_KEY=
VITE_FIREBASE_AUTH_DOMAIN=
VITE_FIREBASE_PROJECT_ID=

# Supabase (Optional)
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
SUPABASE_ANON_KEY=
VITE_SUPABASE_URL=
VITE_SUPABASE_PUBLISHABLE_KEY=
```

Never commit `.env` or any secret keys to version control.

### Development & Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the Vite development server |
| `npm run build` | Build the production bundle to `dist/` |
| `npm run preview` | Preview the production build locally |
| `npm run lint` | Run ESLint across the repository |
| `npm test` | Run Vitest unit tests once |
| `npm run test:watch` | Run Vitest in watch mode |

## API Endpoints

All serverless functions are deployed under `/api/*` via Vercel:

- `GET /api/health` — Service health check
- `POST /api/generatePlan` — Generate a structured trip plan and budget breakdown
- `POST /api/chat` — Sikkanam AI conversational planner
- `GET/POST/DELETE /api/trips` — Manage saved trips
- `GET/POST/DELETE /api/wishlist` — Manage destination wishlist
- `GET/POST/DELETE /api/feedback` — Submit and manage feedback/route queries
- `/api/auth/*` — Google OAuth (`google`, `callback`), `login`, `logout`, `me`, and `firebase-token`

## Security

See [SECURITY.md](SECURITY.md) for security policies and reporting guidelines.

## License

See [LICENSE](LICENSE) for license details.
