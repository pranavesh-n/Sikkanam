export type HttpMethod = "get" | "post" | "put" | "delete";

export interface SpecParam {
  name: string;
  in: "query" | "path" | "header";
  required: boolean;
  type: string;
  description: string;
}

export interface SpecResponse {
  code: string;
  description: string;
  example?: Record<string, unknown>;
}

export interface SpecOperation {
  method: HttpMethod;
  path: string;
  tag: string;
  summary: string;
  description: string;
  requiresAuth?: boolean;
  /** Only safe read-only endpoints may be executed directly from /docs */
  allowLiveCheck?: boolean;
  rateLimit?: string;
  parameters?: SpecParam[];
  requestBody?: {
    required: boolean;
    schemaName: string;
    example: Record<string, unknown>;
  };
  responses: SpecResponse[];
}

export interface SpecSchema {
  name: string;
  description: string;
  fields: Array<{
    name: string;
    type: string;
    required?: boolean;
    description: string;
  }>;
}

export const API_INFO = {
  title: "Sikkanam API",
  version: "2.6.5",
  oasVersion: "3.1",
  description:
    "Interactive read-only reference for Sikkanam — Tamil Nadu Budget Travel Planner & AI. Credentials and internal infrastructure details are omitted. Authenticated endpoints require a valid session issued by the Sikkanam app.",
  servers: [
    { url: "https://sikkanam.vercel.app", description: "Production" },
    { url: "http://localhost:3000", description: "Local Development" },
  ],
};

export const API_TAGS: Array<{ name: string; description: string }> = [
  { name: "system", description: "Service health and availability checks." },
  { name: "ai-planning", description: "AI travel assistant and itinerary generation." },
  { name: "trips", description: "Saved trip itinerary management (session required)." },
  { name: "wishlist", description: "Saved destination favorites (session required)." },
  { name: "feedback", description: "User feedback submissions and history." },
  { name: "auth", description: "Authentication and session lifecycle." },
];

export const API_OPERATIONS: SpecOperation[] = [
  {
    method: "get",
    path: "/api/health",
    tag: "system",
    summary: "Health Check",
    description: "Returns the API availability status and current server timestamp.",
    allowLiveCheck: true,
    responses: [
      {
        code: "200",
        description: "Successful Response",
        example: { status: "ok", timestamp: "2026-12-23T09:00:00.000Z" },
      },
      { code: "405", description: "Method Not Allowed" },
    ],
  },
  {
    method: "post",
    path: "/api/chat",
    tag: "ai-planning",
    summary: "AI Travel Assistant Chat",
    description:
      "Processes up to the latest 10 user/assistant messages and returns a travel-grounded reply. System roles and unsafe inputs are rejected server-side.",
    rateLimit: "30 req/min",
    requestBody: {
      required: true,
      schemaName: "ChatRequest",
      example: {
        messages: [
          { role: "user", content: "Plan a 2-day budget Ooty trip from Coimbatore" },
        ],
      },
    },
    responses: [
      {
        code: "200",
        description: "Successful Response",
        example: { reply: "2-Day Ooty budget plan generated." },
      },
      { code: "400", description: "Validation Error" },
      { code: "429", description: "Rate Limit Exceeded" },
      { code: "500", description: "Internal Server Error" },
    ],
  },
  {
    method: "post",
    path: "/api/generatePlan",
    tag: "ai-planning",
    summary: "Generate Trip Plan",
    description:
      "Builds a budget-aware Tamil Nadu itinerary using dynamic rate models and destination metadata.",
    rateLimit: "20 req/min",
    requestBody: {
      required: true,
      schemaName: "GeneratePlanRequest",
      example: {
        source: "chennai",
        destination: "ooty",
        days: 2,
        budget: 4500,
        travellers: 2,
        style: "budget",
        travellerType: "couple",
      },
    },
    responses: [
      {
        code: "200",
        description: "Successful Response",
        example: {
          plan: {
            source: "chennai",
            destination: "ooty",
            days: 2,
            budget: 4500,
            travellers: 2,
          },
        },
      },
      { code: "400", description: "Invalid Trip Parameters" },
      { code: "429", description: "Rate Limit Exceeded" },
      { code: "500", description: "Internal Server Error" },
    ],
  },
  {
    method: "get",
    path: "/api/trips",
    tag: "trips",
    summary: "List Saved Trips",
    description: "Returns saved trips owned by the authenticated user, ordered newest first.",
    requiresAuth: true,
    allowLiveCheck: true,
    responses: [
      {
        code: "200",
        description: "Successful Response",
        example: {
          trips: [
            {
              id: "<trip-id>",
              name: "Ooty Weekend Escape",
              destination: "ooty",
              duration: 2,
              style: "budget",
              budget: 4000,
            },
          ],
        },
      },
      { code: "401", description: "Unauthorized" },
    ],
  },
  {
    method: "post",
    path: "/api/trips",
    tag: "trips",
    summary: "Save New Trip",
    description: "Creates a new saved trip scoped strictly to the authenticated user.",
    requiresAuth: true,
    requestBody: {
      required: true,
      schemaName: "TripInput",
      example: {
        name: "Ooty Weekend Escape",
        destination: "ooty",
        duration: 2,
        style: "budget",
        budget: 4000,
        itinerary: { days: [{ day: 1, plan: "Botanical Garden & Ooty Lake" }] },
      },
    },
    responses: [
      { code: "201", description: "Created", example: { success: true, trip: { id: "<trip-id>" } } },
      { code: "400", description: "Validation Error" },
      { code: "401", description: "Unauthorized" },
    ],
  },
  {
    method: "put",
    path: "/api/trips",
    tag: "trips",
    summary: "Update Saved Trip",
    description: "Updates allowed fields on an existing trip owned by the authenticated user.",
    requiresAuth: true,
    parameters: [
      {
        name: "id",
        in: "query",
        required: false,
        type: "string",
        description: "Identifier of the trip to update (may also be supplied in body).",
      },
    ],
    requestBody: {
      required: true,
      schemaName: "TripUpdate",
      example: { id: "<trip-id>", name: "Updated Ooty Escape" },
    },
    responses: [
      { code: "200", description: "Successful Response", example: { success: true } },
      { code: "400", description: "Validation Error" },
      { code: "401", description: "Unauthorized" },
      { code: "404", description: "Not Found" },
    ],
  },
  {
    method: "delete",
    path: "/api/trips",
    tag: "trips",
    summary: "Delete Saved Trip",
    description: "Removes a trip owned by the authenticated user.",
    requiresAuth: true,
    parameters: [
      {
        name: "id",
        in: "query",
        required: true,
        type: "string",
        description: "Identifier of the trip to delete.",
      },
    ],
    responses: [
      { code: "200", description: "Successful Response", example: { success: true } },
      { code: "400", description: "Validation Error" },
      { code: "401", description: "Unauthorized" },
      { code: "404", description: "Not Found" },
    ],
  },
  {
    method: "get",
    path: "/api/wishlist",
    tag: "wishlist",
    summary: "Get Wishlist",
    description: "Returns destination IDs saved by the authenticated user.",
    requiresAuth: true,
    allowLiveCheck: true,
    rateLimit: "60 req/min",
    responses: [
      {
        code: "200",
        description: "Successful Response",
        example: { wishlist: ["ooty", "kodaikanal", "madurai"] },
      },
      { code: "401", description: "Unauthorized" },
      { code: "429", description: "Rate Limit Exceeded" },
    ],
  },
  {
    method: "post",
    path: "/api/wishlist",
    tag: "wishlist",
    summary: "Add to Wishlist",
    description: "Adds a destination ID to the authenticated user's wishlist (idempotent).",
    requiresAuth: true,
    rateLimit: "60 req/min",
    requestBody: {
      required: true,
      schemaName: "WishlistInput",
      example: { destinationId: "ooty" },
    },
    responses: [
      { code: "200", description: "Already in Wishlist", example: { success: true } },
      { code: "201", description: "Added to Wishlist", example: { success: true } },
      { code: "400", description: "Validation Error" },
      { code: "401", description: "Unauthorized" },
    ],
  },
  {
    method: "delete",
    path: "/api/wishlist",
    tag: "wishlist",
    summary: "Remove from Wishlist",
    description: "Removes a destination ID from the authenticated user's wishlist.",
    requiresAuth: true,
    rateLimit: "60 req/min",
    parameters: [
      {
        name: "destinationId",
        in: "query",
        required: true,
        type: "string",
        description: "Destination identifier to remove.",
      },
    ],
    responses: [
      { code: "200", description: "Successful Response", example: { success: true } },
      { code: "400", description: "Validation Error" },
      { code: "401", description: "Unauthorized" },
    ],
  },
  {
    method: "get",
    path: "/api/feedback",
    tag: "feedback",
    summary: "List My Feedback",
    description: "Returns feedback entries submitted by the authenticated user.",
    requiresAuth: true,
    allowLiveCheck: true,
    responses: [
      { code: "200", description: "Successful Response", example: { feedbacks: [] } },
      { code: "401", description: "Unauthorized" },
    ],
  },
  {
    method: "post",
    path: "/api/feedback",
    tag: "feedback",
    summary: "Submit Feedback",
    description: "Stores a new feedback message. Supports guest and authenticated submissions.",
    rateLimit: "10 req/min",
    requestBody: {
      required: true,
      schemaName: "FeedbackInput",
      example: {
        type: "suggestion",
        message: "Add more heritage destinations.",
        appVersion: "v2.6.5",
      },
    },
    responses: [
      { code: "201", description: "Created", example: { success: true } },
      { code: "400", description: "Validation Error" },
      { code: "429", description: "Rate Limit Exceeded" },
    ],
  },
  {
    method: "delete",
    path: "/api/feedback",
    tag: "feedback",
    summary: "Delete Feedback",
    description: "Deletes a feedback entry owned by the authenticated user.",
    requiresAuth: true,
    parameters: [
      {
        name: "id",
        in: "query",
        required: true,
        type: "string",
        description: "Feedback entry identifier to delete.",
      },
    ],
    responses: [
      { code: "200", description: "Successful Response", example: { success: true } },
      { code: "400", description: "Validation Error" },
      { code: "401", description: "Unauthorized" },
      { code: "404", description: "Not Found" },
    ],
  },
  {
    method: "get",
    path: "/api/auth/me",
    tag: "auth",
    summary: "Get Current Session",
    description: "Checks whether the current browser holds a valid authenticated session.",
    allowLiveCheck: true,
    rateLimit: "60 req/min",
    responses: [
      { code: "200", description: "Successful Response", example: { loggedIn: false } },
      { code: "429", description: "Rate Limit Exceeded" },
    ],
  },
  {
    method: "get",
    path: "/api/auth/google",
    tag: "auth",
    summary: "Start Google Sign-In",
    description: "Initiates the server-side OAuth redirect flow. Read-only in docs.",
    rateLimit: "20 req/min",
    responses: [
      { code: "302", description: "Redirect to identity provider" },
      { code: "429", description: "Rate Limit Exceeded" },
    ],
  },
  {
    method: "get",
    path: "/api/auth/callback",
    tag: "auth",
    summary: "OAuth Callback",
    description: "Server-side callback that validates the OAuth response and establishes a session.",
    parameters: [
      { name: "code", in: "query", required: true, type: "string", description: "Authorization code." },
      { name: "state", in: "query", required: true, type: "string", description: "Anti-CSRF state value." },
    ],
    responses: [
      { code: "302", description: "Redirect to /profile" },
      { code: "400", description: "Invalid Request" },
      { code: "401", description: "Unauthorized" },
      { code: "403", description: "Forbidden" },
    ],
  },
  {
    method: "post",
    path: "/api/auth/login",
    tag: "auth",
    summary: "Exchange Identity Token",
    description: "Verifies an external identity token server-side and creates a session cookie. Origin-checked.",
    rateLimit: "20 req/min",
    requestBody: {
      required: true,
      schemaName: "LoginRequest",
      example: { idToken: "<provider-id-token-omitted>" },
    },
    responses: [
      { code: "200", description: "Successful Response", example: { success: true } },
      { code: "401", description: "Unauthorized" },
      { code: "403", description: "Forbidden" },
      { code: "429", description: "Rate Limit Exceeded" },
    ],
  },
  {
    method: "post",
    path: "/api/auth/logout",
    tag: "auth",
    summary: "Sign Out",
    description: "Clears the active authenticated session. Origin-checked.",
    rateLimit: "30 req/min",
    responses: [
      { code: "200", description: "Successful Response", example: { success: true } },
      { code: "403", description: "Forbidden" },
      { code: "429", description: "Rate Limit Exceeded" },
    ],
  },
];

export const API_SCHEMAS: SpecSchema[] = [
  {
    name: "ChatRequest",
    description: "Conversation payload sent to the AI travel assistant.",
    fields: [
      { name: "messages", type: "array<ChatMessage>", required: true, description: "1 to 10 messages." },
    ],
  },
  {
    name: "ChatMessage",
    description: "Single message turn.",
    fields: [
      { name: "role", type: '"user" | "assistant"', required: true, description: "Sender role." },
      { name: "content", type: "string", required: true, description: "Plain text content." },
    ],
  },
  {
    name: "GeneratePlanRequest",
    description: "Parameters used to generate a structured trip plan.",
    fields: [
      { name: "source", type: "string", required: true, description: "Origin city identifier." },
      { name: "destination", type: "string", required: true, description: "Destination identifier." },
      { name: "days", type: "integer (1–30)", required: true, description: "Trip duration in days." },
      { name: "budget", type: "number", required: true, description: "Per-person budget in INR." },
      { name: "travellers", type: "integer (1–50)", required: true, description: "Number of travellers." },
      { name: "style", type: '"budget" | "standard" | "comfort"', description: "Travel style tier." },
      { name: "travellerType", type: '"solo" | "couple" | "family" | "friends" | "seniors"', description: "Group profile." },
    ],
  },
  {
    name: "TripInput",
    description: "Payload for saving a trip itinerary.",
    fields: [
      { name: "name", type: "string (max 150)", required: true, description: "Trip display name." },
      { name: "destination", type: "string (max 100)", required: true, description: "Destination identifier." },
      { name: "duration", type: "integer (1–30)", required: true, description: "Number of days." },
      { name: "style", type: '"budget" | "standard" | "comfort" | "luxury"', required: true, description: "Trip style." },
      { name: "budget", type: "number | string | object", required: true, description: "Budget summary." },
      { name: "itinerary", type: "object", required: true, description: "Structured day-by-day plan." },
    ],
  },
  {
    name: "FeedbackInput",
    description: "User feedback submission.",
    fields: [
      { name: "type", type: "string (max 50)", description: "Category label." },
      { name: "message", type: "string (max 2000)", required: true, description: "Feedback text." },
      { name: "appVersion", type: "string (max 50)", description: "Client version string." },
      { name: "deviceInfo", type: "string (max 300)", description: "Optional browser/device info." },
    ],
  },
  {
    name: "WishlistInput",
    description: "Destination identifier for wishlist operations.",
    fields: [
      { name: "destinationId", type: "string (max 120)", required: true, description: "Destination ID." },
    ],
  },
  {
    name: "LoginRequest",
    description: "External identity token exchange payload.",
    fields: [
      { name: "idToken", type: "string", required: true, description: "Signed provider ID token (never hardcoded)." },
    ],
  },
];
