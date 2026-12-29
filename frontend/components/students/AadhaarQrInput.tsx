"use client";
import { useEffect, useRef, useState } from "react";
import { decodeQr, decodeQrFrame } from "@/lib/qr-decode";

/** Takes an Aadhaar QR code from the camera, a photo, or a handheld scanner (which types what it reads). */
export function AadhaarQrInput({ onScanned }: { onScanned: (text: string) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [typed, setTyped] = useState("");
  const [canUseCamera, setCanUseCamera] = useState<boolean | null>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [readingPhoto, setReadingPhoto] = useState(false);
  const photoRef = useRef<HTMLInputElement>(null);
  const onScannedRef = useRef(onScanned);
  onScannedRef.current = onScanned;

  useEffect(() => {
    setCanUseCamera(!!navigator.mediaDevices?.getUserMedia); // browsers offer it only on https pages
  }, []);

  const readPhoto = async (file: File) => {
    setCameraOn(false);
    setCameraError("");
    setReadingPhoto(true);
    const text = await decodeQr(file);
    setReadingPhoto(false);
    if (text) onScannedRef.current(text);
    else setCameraError("No QR code could be read in that photo. Go closer so the code fills most of the picture, keep it flat and sharp, and try again.");
  };

  // A scanner types the whole code in one burst; read it once the typing stops.
  useEffect(() => {
    if (!typed.trim()) return;
    const timer = setTimeout(() => { setTyped(""); onScannedRef.current(typed); }, 700);
    return () => clearTimeout(timer);
  }, [typed]);

  useEffect(() => {
    if (!cameraOn) return;
    let stopped = false;
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const look = async () => {
      const video = videoRef.current;
      const text = video && video.readyState >= 2 ? await decodeQrFrame(video) : "";
      if (stopped) return;
      if (text) { setCameraOn(false); onScannedRef.current(text); } else timer = setTimeout(look, 250);
    };
    navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false })
      .then(async (opened) => {
        stream = opened;
        const video = videoRef.current;
        if (stopped || !video) { opened.getTracks().forEach((track) => track.stop()); return; }
        video.srcObject = opened;
        await video.play();
        void look();
      })
      .catch((error: Error) => {
        if (stopped) return;
        setCameraOn(false);
        setCameraError(error.name === "NotAllowedError"
          ? "The camera is blocked. Allow it in the browser and try again."
          : "The camera could not be opened. Close other apps that use it and try again.");
      });
    return () => { stopped = true; clearTimeout(timer); stream?.getTracks().forEach((track) => track.stop()); };
  }, [cameraOn]);

  return (
    <div style={{ width: "100%", maxWidth: 520, marginBottom: 16, border: "1px solid #e5e7eb", borderRadius: 12, padding: "16px 18px" }}>
      <p style={{ margin: "0 0 4px", fontSize: 14, fontWeight: 700, color: "#111827" }}>Aadhaar QR code</p>
      <p style={{ margin: "0 0 10px", fontSize: 12, color: "#6b7280" }}>Fills in the name, date of birth, gender and address.</p>
      {cameraOn && (
        <video ref={videoRef} muted playsInline aria-label="Camera"
          style={{ width: "100%", borderRadius: 8, background: "#111827", marginBottom: 10 }} />
      )}
      {canUseCamera && (
        <button type="button" onClick={() => { setCameraError(""); setCameraOn((on) => !on); }}
          style={{ width: "100%", padding: "9px 16px", background: "#6c3ce1", color: "#fff", border: "none", borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: "pointer", marginBottom: 10 }}>
          {cameraOn ? "Stop camera" : "Scan with camera"}
        </button>
      )}
      <button type="button" disabled={readingPhoto} onClick={() => photoRef.current?.click()}
        style={{ width: "100%", padding: "9px 16px", background: "#fff", color: "#374151", border: "1px solid #d1d5db", borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: "pointer", marginBottom: 10 }}>
        {readingPhoto ? "Reading the photo..." : "Use a photo of the QR code"}
      </button>
      <input ref={photoRef} type="file" accept="image/*" aria-label="Photo of the QR code" style={{ display: "none" }}
        onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void readPhoto(file); }} />
      {cameraOn && <p style={{ margin: "0 0 10px", fontSize: 12, color: "#6b7280" }}>Hold the card so the QR code fills most of the picture.</p>}
      {cameraError && <p role="alert" style={{ margin: "0 0 10px", fontSize: 12, color: "#dc2626" }}>{cameraError}</p>}
      <label htmlFor="aadhaar-qr" style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#374151", marginBottom: 4 }}>Handheld scanner</label>
      <textarea id="aadhaar-qr" rows={2} autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false}
        placeholder="Click here, then scan the card"
        style={{ width: "100%", boxSizing: "border-box", padding: "8px 10px", border: "1px solid #d1d5db", borderRadius: 8, fontSize: 12, resize: "none" }} />
      {canUseCamera === false && (
        <p style={{ margin: "6px 0 0", fontSize: 11, color: "#6b7280" }}>The camera cannot be used on this page. It works on a secure (https) address. A photo or a handheld scanner works here.</p>
      )}
    </div>
  );
}
