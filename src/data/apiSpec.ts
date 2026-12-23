export type HttpMethod = "get" | "post" | "put" | "delete";

export interface SpecParam {
  name: string;
  in: "query";
  required: boolean;
  type: string;
  description: string;
}

export interface SpecResponse {
  code: string;
  description: string;
}

export interface SpecOperation {
  method: HttpMethod;
  path: string;
  tag: string;
  summary: string;
  description: string;
  requiresAuth?: boolean;
  /** Only safe read-only GET endpoints may be executed directly from /docs */
  allowLiveCheck?: boolean;
  parameters?: SpecParam[];
  requestBody?: {
    example: Record<string, unknown>;
  };
  responses: SpecResponse[];
}

export const API_INFO = {
  title: "Sikkanam API",
  version: "2.6.5",
  servers: [{ url: "https://sikkanam.vercel.app" }],
};

export const API_TAGS: Array<{ name: string }> = [
  { name: "system" },
  { name: "ai-planning" },
  { name: "trips" },
  { name: "wishlist" },
  { name: "feedback" },
  { name: "session" },
];

export const API_OPERATIONS: SpecOperation[] = [
  {
    method: "get",
    path: "/api/health",
    tag: "system",
    summary: "Health Check",
    description: "Returns API availability status and current timestamp.",
    allowLiveCheck: true,
    responses: [
      { code: "200", description: "OK" },
      { code: "405", description: "Method Not Allowed" },
    ],
  },
  {
    method: "post",
    path: "/api/chat",
    tag: "ai-planning",
    summary: "AI Travel Assistant Chat",
    description: "Sends conversation messages and returns a travel-focused reply.",
    requestBody: {
      example: {
        messages: [
          { role: "user", content: "Plan a 2-day budget Ooty trip from Coimbatore" },
        ],
      },
    },
    responses: [
      { code: "200", description: "OK" },
      { code: "400", description: "Bad Request" },
      { code: "429", description: "Too Many Requests" },
    ],
  },
  {
    method: "post",
    path: "/api/generatePlan",
    tag: "ai-planning",
    summary: "Generate Trip Plan",
    description: "Generates a budget-aware Tamil Nadu itinerary for the given trip inputs.",
    requestBody: {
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
      { code: "200", description: "OK" },
      { code: "400", description: "Bad Request" },
      { code: "429", description: "Too Many Requests" },
    ],
  },
  {
    method: "get",
    path: "/api/trips",
    tag: "trips",
    summary: "List Saved Trips",
    description: "Returns saved trips for the signed-in user.",
    requiresAuth: true,
    allowLiveCheck: true,
    responses: [
      { code: "200", description: "OK" },
      { code: "401", description: "Unauthorized" },
    ],
  },
  {
    method: "post",
    path: "/api/trips",
    tag: "trips",
    summary: "Save New Trip",
    description: "Creates a saved trip for the signed-in user.",
    requiresAuth: true,
    requestBody: {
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
      { code: "201", description: "Created" },
      { code: "400", description: "Bad Request" },
      { code: "401", description: "Unauthorized" },
    ],
  },
  {
    method: "put",
    path: "/api/trips",
    tag: "trips",
    summary: "Update Saved Trip",
    description: "Updates fields on an existing trip owned by the signed-in user.",
    requiresAuth: true,
    parameters: [
      { name: "id", in: "query", required: false, type: "string", description: "Trip ID." },
    ],
    requestBody: {
      example: { id: "<trip-id>", name: "Updated Ooty Escape" },
    },
    responses: [
      { code: "200", description: "OK" },
      { code: "400", description: "Bad Request" },
      { code: "401", description: "Unauthorized" },
      { code: "404", description: "Not Found" },
    ],
  },
  {
    method: "delete",
    path: "/api/trips",
    tag: "trips",
    summary: "Delete Saved Trip",
    description: "Deletes a trip owned by the signed-in user.",
    requiresAuth: true,
    parameters: [
      { name: "id", in: "query", required: true, type: "string", description: "Trip ID." },
    ],
    responses: [
      { code: "200", description: "OK" },
      { code: "400", description: "Bad Request" },
      { code: "401", description: "Unauthorized" },
      { code: "404", description: "Not Found" },
    ],
  },
  {
    method: "get",
    path: "/api/wishlist",
    tag: "wishlist",
    summary: "Get Wishlist",
    description: "Returns saved destination IDs for the signed-in user.",
    requiresAuth: true,
    allowLiveCheck: true,
    responses: [
      { code: "200", description: "OK" },
      { code: "401", description: "Unauthorized" },
    ],
  },
  {
    method: "post",
    path: "/api/wishlist",
    tag: "wishlist",
    summary: "Add to Wishlist",
    description: "Adds a destination to the signed-in user's wishlist.",
    requiresAuth: true,
    requestBody: {
      example: { destinationId: "ooty" },
    },
    responses: [
      { code: "200", description: "Already Saved" },
      { code: "201", description: "Created" },
      { code: "400", description: "Bad Request" },
      { code: "401", description: "Unauthorized" },
    ],
  },
  {
    method: "delete",
    path: "/api/wishlist",
    tag: "wishlist",
    summary: "Remove from Wishlist",
    description: "Removes a destination from the signed-in user's wishlist.",
    requiresAuth: true,
    parameters: [
      {
        name: "destinationId",
        in: "query",
        required: true,
        type: "string",
        description: "Destination ID.",
      },
    ],
    responses: [
      { code: "200", description: "OK" },
      { code: "400", description: "Bad Request" },
      { code: "401", description: "Unauthorized" },
    ],
  },
  {
    method: "get",
    path: "/api/feedback",
    tag: "feedback",
    summary: "List My Feedback",
    description: "Returns feedback submitted by the signed-in user.",
    requiresAuth: true,
    allowLiveCheck: true,
    responses: [
      { code: "200", description: "OK" },
      { code: "401", description: "Unauthorized" },
    ],
  },
  {
    method: "post",
    path: "/api/feedback",
    tag: "feedback",
    summary: "Submit Feedback",
    description: "Submits a feedback message (guest or signed-in).",
    requestBody: {
      example: {
        type: "suggestion",
        message: "Add more heritage destinations.",
        appVersion: "v2.6.5",
      },
    },
    responses: [
      { code: "201", description: "Created" },
      { code: "400", description: "Bad Request" },
      { code: "429", description: "Too Many Requests" },
    ],
  },
  {
    method: "delete",
    path: "/api/feedback",
    tag: "feedback",
    summary: "Delete Feedback",
    description: "Deletes a feedback entry owned by the signed-in user.",
    requiresAuth: true,
    parameters: [
      { name: "id", in: "query", required: true, type: "string", description: "Feedback ID." },
    ],
    responses: [
      { code: "200", description: "OK" },
      { code: "400", description: "Bad Request" },
      { code: "401", description: "Unauthorized" },
      { code: "404", description: "Not Found" },
    ],
  },
  {
    method: "get",
    path: "/api/auth/me",
    tag: "session",
    summary: "Check Session",
    description: "Checks whether the current user is signed in.",
    allowLiveCheck: true,
    responses: [{ code: "200", description: "OK" }],
  },
];
