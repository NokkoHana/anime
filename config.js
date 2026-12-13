const firebaseConfig = {
    apiKey: "AIzaSyA-QvRHFmkEsBQsEqErLTdyB2cYEX2ZeIQ",
    authDomain: "anime-f0cfe.firebaseapp.com",
    projectId: "anime-f0cfe",
    storageBucket: "anime-f0cfe.firebasestorage.app",
    messagingSenderId: "355373046622",
    appId: "1:355373046622:web:5a443ff478717530654dcf",
    measurementId: "G-5S4XMRYBYG"
};

const ANILIST_ENDPOINT = "https://graphql.anilist.co";
const ANIMETHEMES_ENDPOINT = "https://api.animethemes.moe";

tailwind.config = {
    darkMode: "class",
    theme: {
        extend: {
            fontFamily: {
                sans: ["Inter", "sans-serif"],
                display: ["Overpass", "sans-serif"],
            },
            colors: {
                ani: {
                    bg: "#09111c",
                    surface: "#111c2b",
                    surfaceLight: "#18263a",
                    input: "#070d16",
                    blue: "#3db4f2",
                    blueDark: "#238bc2",
                    purple: "#9256f3",
                    pink: "#e85d75",
                    green: "#4cca51",
                    gold: "#fbbf24",
                    text: "#edf1f5",
                    muted: "#8ba0b8"
                }
            },
            animation: {
                "fade-in": "fadeIn 0.3s ease-out forwards",
                "slide-up": "slideUp 0.4s cubic-bezier(0.16, 1, 0.3, 1) forwards",
                "pop": "popIn 0.35s cubic-bezier(0.34, 1.56, 0.64, 1) forwards",
            },
            keyframes: {
                fadeIn: { "0%": { opacity: "0" }, "100%": { opacity: "1" } },
                slideUp: { "0%": { opacity: "0", transform: "translateY(16px)" }, "100%": { opacity: "1", transform: "translateY(0)" } },
                popIn: { "0%": { opacity: "0", transform: "scale(0.9)" }, "100%": { opacity: "1", transform: "scale(1)" } }
            }
        }
    }
};