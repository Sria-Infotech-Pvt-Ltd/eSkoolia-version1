// Server-side backend URL used by Next.js rewrites (proxying).
// Derives the port from NEXT_PUBLIC_BACKEND_PORT so there is a single source
// of truth — set it in .env and both the browser and proxy use the same port.
const BACKEND_PORT = process.env.NEXT_PUBLIC_BACKEND_PORT || "8000";
// Falls back to NEXT_PUBLIC_API_URL/NEXT_PUBLIC_API_BASE_URL (the same vars
// frontend/lib/api.ts reads) so a cross-device setup — backend running on
// another machine on the LAN — also works for requests proxied through this
// rewrite, not just the ones frontend code sends directly to API_BASE_URL.
const BACKEND_URL =
  process.env.BACKEND_URL ||
  process.env.NEXT_PUBLIC_API_BASE_URL ||
  process.env.NEXT_PUBLIC_API_URL ||
  `http://127.0.0.1:${BACKEND_PORT}`;

// Sent with every page. Other sites cannot show ours inside a frame, a file is only ever opened as what it is,
// school addresses are not passed on to other sites, and the camera, microphone and location are for us alone.
const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(self), payment=(), usb=()" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'self'; object-src 'none'; base-uri 'self'; form-action 'self'" },
];

// Addresses of older pages, and the page that does the work now. Old bookmarks keep working.
const MOVED = {
  "/academics/planning-studio": [
    "/academics/homework-add", "/academics/homework-list", "/academics/homework-evaluation-report", "/academics/lesson-planner", "/academics/lessons",
    "/academics/topics", "/academics/syllabus-list", "/academics/upload-content", "/academics/assignment-list", "/academics/study-material-list", "/academics/other-downloads-list",
  ],
  "/academics/timetable": ["/academics/class-routine"],
  "/exams/schedule": ["/exams/schedule-report"],
  "/exams/schedule?step=2": ["/exams/exam-plan/admit-card"],
  "/exams/schedule?step=3": ["/exams/exam-plan/seat-plan"],
  "/exams/schedule?step=4": ["/exams/online-exam"],
  "/exams/marks-register-create": ["/exams/marks-register", "/exams/attendance", "/exams/attendance-report"],
  "/reports/examination/result-summary": ["/exams/merit-report"],
  "/reports/examination/marks": ["/exams/student-report"],
  "/fees/configuration": ["/fees/groups", "/fees/types", "/fees/master"],
  "/fees/fee-assignment": ["/fees/enroll-student"],
  "/fees/dues-reminders": ["/fees/due"],
  "/fees/year-end": ["/fees/carry-forward"],
  "/students/list": ["/student", "/students"],
  "/settings/smtp": ["/students/sms-sending-time"],
  "/administration": ["/admin"],
};

const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // No page uses next/image; its resizing service stays closed.
  images: { unoptimized: true },
  basePath: "",
  // Allow Next.js dev server to serve _next/* assets to eskoolia subdomains
  allowedDevOrigins: ["*.eskoolia.local", "192.168.1.40"],
  eslint: {
    ignoreDuringBuilds: true,
  },

  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },

  // The short addresses people type.
  async redirects() {
    const to = (source, destination) => ({ source, destination, permanent: false });
    return [
      ...["teacher", "parent"].map((portal) => to(`/${portal}`, `/${portal}/home`)),
      ...Object.entries(MOVED).flatMap(([destination, old]) => old.map((source) => to(source, destination))),
    ];
  },

  // Proxy all Django API paths through the Next.js server so the same
  // hostname (e.g. zphschool.eskoolia.com) works for both the frontend
  // and the backend without requiring nginx to split traffic.
  async rewrites() {
    return [
      // Main versioned API
      { source: "/api/v1/:path*", destination: `${BACKEND_URL}/api/v1/:path*` },
      // The older addresses. All of them are Django's; the website answers none itself.
      { source: "/api/:path*", destination: `${BACKEND_URL}/api/:path*` },
      { source: "/media/:path*", destination: `${BACKEND_URL}/media/:path*` },
      { source: "/admissions/:path*", destination: `${BACKEND_URL}/admissions/:path*` },
    ];
  },

  webpack: (config, { dev, isServer }) => {
    // Avoid intermittent Windows file-lock rename failures in .next/cache/webpack.
    if (dev) {
      config.cache = { type: "memory" };
    }

    return config;
  },
};

export default nextConfig;
