import { useEffect, useState } from "react";
import { Icon } from "./Icon";
import type { VideoResult, WebImageResult } from "../types";

function proxied(url: string): string {
  return `/api/image-proxy?url=${encodeURIComponent(url)}`;
}

function WebImageCard({ image, onOpen }: { image: WebImageResult; onOpen: () => void }) {
  const [attempt, setAttempt] = useState(0);
  const sources = [
    proxied(image.thumbnailUrl || image.imageUrl),
    image.thumbnailUrl || image.imageUrl,
    image.imageUrl,
  ].filter((value, index, all) => Boolean(value) && all.indexOf(value) === index);
  const failed = attempt >= sources.length;

  return (
    <article className="web-image-card">
      <button type="button" className="web-image-thumb" onClick={onOpen} aria-label={`View ${image.title}`}>
        {failed ? (
          <span className="web-image-fallback">
            <Icon name="image" size={20} />
            <small>Preview unavailable</small>
          </span>
        ) : (
          <img
            src={sources[attempt]}
            alt={image.title}
            loading="lazy"
            draggable={false}
            referrerPolicy="no-referrer"
            onError={() => setAttempt((value) => value + 1)}
          />
        )}
      </button>
      <strong>{image.title}</strong>
      {image.description && <small>{image.description}</small>}
      <a className="web-image-source" href={image.sourceUrl} target="_blank" rel="noreferrer">View source <Icon name="arrow" size={12} /></a>
    </article>
  );
}

function WebImageViewer({ images, index, onClose }: { images: WebImageResult[]; index: number; onClose: () => void }) {
  const image = images[index];
  const [attempt, setAttempt] = useState(0);
  const sources = [image ? proxied(image.imageUrl || image.thumbnailUrl) : "", image?.imageUrl || "", image?.thumbnailUrl || ""]
    .filter((value, at, all) => Boolean(value) && all.indexOf(value) === at);
  const failed = attempt >= sources.length;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    setAttempt(0);
  }, [index]);

  if (!image) return null;

  return (
    <div className="web-image-viewer" role="dialog" aria-modal="true" aria-label={image.title} onClick={onClose}>
      <div className="web-image-viewer-panel" onClick={(event) => event.stopPropagation()}>
        <button type="button" className="web-image-viewer-close" onClick={onClose} aria-label="Close image">
          <Icon name="close" size={18} />
        </button>
        <div className="web-image-viewer-image">
          {failed ? (
            <span className="web-image-fallback"><Icon name="image" size={28} /><small>Preview unavailable</small></span>
          ) : (
            <img
              src={sources[attempt]}
              alt={image.title}
              referrerPolicy="no-referrer"
              draggable={false}
              onError={() => setAttempt((value) => value + 1)}
            />
          )}
        </div>
        <div className="web-image-viewer-meta">
          <strong>{image.title}</strong>
          {image.description && <span>{image.description}</span>}
          <a href={image.sourceUrl} target="_blank" rel="noreferrer">View original source <Icon name="arrow" size={12} /></a>
        </div>
      </div>
    </div>
  );
}

export function WebImageGallery({ images, label, compact }: { images: WebImageResult[]; label?: string; compact?: boolean }) {
  const [viewer, setViewer] = useState<number | null>(null);
  const [showAll, setShowAll] = useState(false);
  if (!images.length) return null;
  const visible = compact && !showAll ? images.slice(0, 4) : images;
  return (
    <div className={compact ? "web-image-gallery web-image-gallery-compact" : "web-image-gallery"}>
      {label && (
        <div className="web-image-heading">
          <Icon name="image" size={14} />
          <span>{label}</span>
          {compact && images.length > 4 && (
            <button type="button" className="web-image-more" onClick={() => setShowAll((v) => !v)}>
              {showAll ? "Show less" : `+${images.length - 4} more`}
            </button>
          )}
        </div>
      )}
      <div className={compact ? "web-image-results web-image-results-compact" : "web-image-results"}>
        {visible.map((image, index) => (
          <WebImageCard key={`${image.imageUrl}-${index}`} image={image} onOpen={() => setViewer(images.indexOf(image))} />
        ))}
      </div>
      {viewer !== null && <WebImageViewer images={images} index={viewer} onClose={() => setViewer(null)} />}
    </div>
  );
}

export function WebVideoGallery({ videos, label }: { videos: VideoResult[]; label?: string }) {
  if (!videos.length) return null;
  return (
    <div className="web-image-gallery">
      {label && (
        <div className="web-image-heading">
          <Icon name="video" size={14} />
          <span>{label}</span>
        </div>
      )}
      <div className="web-image-results">
        {videos.map((video) => (
          <article className="web-image-card web-video-card" key={video.videoId}>
            <a className="web-image-thumb web-video-thumb" href={video.url} target="_blank" rel="noreferrer" aria-label={`Watch ${video.title}`}>
              {video.thumbnailUrl ? <img src={video.thumbnailUrl} alt={video.title} loading="lazy" referrerPolicy="no-referrer" draggable={false} /> : null}
              <span className="web-video-play" aria-hidden="true">
                <Icon name="video" size={16} />
              </span>
            </a>
            <strong>{video.title}</strong>
            {video.description && <small>{video.description}</small>}
            <a className="web-image-source" href={video.url} target="_blank" rel="noreferrer">Watch on YouTube <Icon name="arrow" size={12} /></a>
          </article>
        ))}
      </div>
    </div>
  );
}
