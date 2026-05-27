import { useState, useEffect, useRef } from 'react';
import { uploadHeadshot, createJob, getJobStatus, subscribeToJob } from './api';

const STYLES_INFO = {
  "futuristic_vogue": {
    label: "Futuristic Vogue",
    desc: "High-fashion runway style, hyper-realistic, dramatic avant-garde look."
  },
  "corporate_professional": {
    label: "Corporate Professional",
    desc: "Classic professional headshot with natural light and clean studio backdrop."
  },
  "cyberpunk_neo": {
    label: "Cyberpunk Neo",
    desc: "Neon-lit city streets, vibrant colors, futuristic cyberpunk tech aesthetic."
  },
  "watercolor_portrait": {
    label: "Watercolor Portrait",
    desc: "Dreamy, artistic look in soft watercolor painting style."
  },
  "vintage_retro": {
    label: "Vintage Retro",
    desc: "60s magazine visual style, warm film grain tones, nostalgic vibe."
  }
};

const SUGGESTIONS = [
  "Podcast host looking confident",
  "Gamer streamer with glowing gaming headset",
  "Travel vlogger in front of scenic mountains",
  "Fitness coach smiling in gym outfit",
  "Tech entrepreneur presenting at a conference"
];

function App() {
  // Form states
  const [file, setFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [headshotUrl, setHeadshotUrl] = useState('');
  const [prompt, setPrompt] = useState('');
  const [numThumbnails, setNumThumbnails] = useState(3);
  
  // Job states
  const [generating, setGenerating] = useState(false);
  const [activeJob, setActiveJob] = useState(null);
  const [thumbnails, setThumbnails] = useState([]);
  const [error, setError] = useState(null);
  
  // History state
  const [history, setHistory] = useState([]);
  
  // Lightbox modal state
  const [activeLightbox, setActiveLightbox] = useState(null);
  const [selectedSize, setSelectedSize] = useState('large'); // default: large (1080x1080)
  
  // Ref for drag-and-drop file input
  const fileInputRef = useRef(null);
  const [isDragging, setIsDragging] = useState(false);
  
  // SSE subscription ref
  const sseRef = useRef(null);

  // Load history from localStorage on mount
  useEffect(() => {
    refreshHistory();
    
    // Cleanup SSE on unmount
    return () => {
      if (sseRef.current) sseRef.current.close();
    };
  }, []);

  const refreshHistory = async () => {
    try {
      const savedIds = JSON.parse(localStorage.getItem('thumbnail_job_ids') || '[]');
      if (savedIds.length > 0) {
        const jobs = await Promise.all(
          savedIds.map(id => getJobStatus(id).catch(() => null))
        );
        // Filter out any null responses
        setHistory(jobs.filter(j => j !== null));
      }
    } catch (err) {
      console.error("Failed to load history", err);
    }
  };

  // Drag and drop events
  const handleDragOver = (e) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = async (e) => {
    e.preventDefault();
    setIsDragging(false);
    const droppedFile = e.dataTransfer.files[0];
    if (droppedFile && droppedFile.type.startsWith('image/')) {
      await handleUpload(droppedFile);
    } else {
      setError("Please drop a valid image file.");
    }
  };

  const handleFileChange = async (e) => {
    const selectedFile = e.target.files[0];
    if (selectedFile) {
      await handleUpload(selectedFile);
    }
  };

  const handleUpload = async (fileObj) => {
    setFile(fileObj);
    setUploading(true);
    setError(null);
    try {
      const result = await uploadHeadshot(fileObj);
      setHeadshotUrl(result.url);
    } catch (err) {
      setError(err.message || "Failed to upload photo. Make sure the backend is running.");
      setFile(null);
    } finally {
      setUploading(false);
    }
  };

  const triggerFileInput = () => {
    if (fileInputRef.current) fileInputRef.current.click();
  };

  const handleCreateJob = async (e) => {
    e.preventDefault();
    if (!headshotUrl) {
      setError("Please upload a headshot photo first.");
      return;
    }
    if (!prompt.trim()) {
      setError("Please enter a prompt describing the thumbnail style.");
      return;
    }
    
    setError(null);
    setGenerating(true);
    setThumbnails([]);
    
    try {
      // 1. Create the job on backend
      const response = await createJob(prompt, numThumbnails, headshotUrl);
      const jobId = response.job_id;
      
      // 2. Fetch the job details immediately to get initial thumbnail IDs & styles
      const jobDetails = await getJobStatus(jobId);
      setActiveJob(jobDetails);
      setThumbnails(jobDetails.thumbnails);
      
      // 3. Save Job ID in localStorage history
      const savedIds = JSON.parse(localStorage.getItem('thumbnail_job_ids') || '[]');
      if (!savedIds.includes(jobId)) {
        const updatedIds = [jobId, ...savedIds].slice(0, 8); // Keep last 8 jobs
        localStorage.setItem('thumbnail_job_ids', JSON.stringify(updatedIds));
      }
      
      // 4. Subscribe to Real-Time SSE Updates
      subscribe(jobId);
    } catch (err) {
      setError(err.message || "Failed to start generation. Make sure the backend is running.");
      setGenerating(false);
    }
  };

  const subscribe = (jobId) => {
    if (sseRef.current) sseRef.current.close();

    sseRef.current = subscribeToJob(jobId, {
      onThumbnailReady: (data) => {
        // data contains: { thumbnail_id, variants, style_name, imagekit_url }
        setThumbnails(prev => prev.map(t => {
          if (t.id === data.thumbnail_id || t.style_name === data.style_name) {
            return {
              ...t,
              id: data.thumbnail_id,
              status: "uploaded",
              imagekit_url: data.imagekit_url,
              variants: data.variants
            };
          }
          return t;
        }));
      },
      onThumbnailFailed: (data) => {
        // data contains: { thumbnail_id, error_message }
        setThumbnails(prev => prev.map(t => {
          if (t.id === data.thumbnail_id) {
            return {
              ...t,
              status: "failed",
              error_message: data.error_message
            };
          }
          return t;
        }));
      },
      onJobComplete: (data) => {
        setGenerating(false);
        // Refresh active job status to capture complete DB state
        getJobStatus(jobId).then(details => {
          setActiveJob(details);
          setThumbnails(details.thumbnails);
        });
        refreshHistory();
      },
      onError: (err) => {
        console.error("SSE Connection Error", err);
        // On connection errors, attempt to fetch status manually after a short delay
        setTimeout(async () => {
          try {
            const details = await getJobStatus(jobId);
            setActiveJob(details);
            setThumbnails(details.thumbnails);
            const allFinished = details.thumbnails.every(t => t.status === "uploaded" || t.status === "failed");
            if (allFinished) {
              setGenerating(false);
              refreshHistory();
            }
          } catch (e) {
            console.error("Reconciliation fetch failed", e);
          }
        }, 3000);
      }
    });
  };

  const handleSelectHistoryJob = (job) => {
    setActiveJob(job);
    setThumbnails(job.thumbnails);
    // If the selected history job is still processing, subscribe to it!
    if (job.status === "processing" || job.status === "pending") {
      setGenerating(true);
      subscribe(job.id);
    } else {
      setGenerating(false);
      if (sseRef.current) {
        sseRef.current.close();
        sseRef.current = null;
      }
    }
  };

  const openLightbox = (thumb) => {
    if (thumb.status !== 'uploaded') return;
    setActiveLightbox(thumb);
    setSelectedSize('large'); // default variant
  };

  const closeLightbox = () => {
    setActiveLightbox(null);
  };

  const getActiveImageUrl = () => {
    if (!activeLightbox) return '';
    const variants = activeLightbox.variants;
    if (variants && variants[selectedSize]) {
      return variants[selectedSize];
    }
    return activeLightbox.imagekit_url;
  };

  return (
    <>
      <header className="app-header">
        <div className="brand-badge">Bulk Studio AI</div>
        <h1 className="app-title">BULK THUMBNAIL AI</h1>
        <p className="app-subtitle">
          Transform a single headshot into high-quality, customized thumbnail packages in multiple styles simultaneously.
        </p>
      </header>

      <main className="dashboard-grid">
        {/* Left Side: Generator Controls Panel */}
        <section className="glass-card">
          <h2 className="section-title">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/>
            </svg>
            Generation Console
          </h2>
          
          <form onSubmit={handleCreateJob}>
            {/* Step 1: Upload Headshot */}
            <div className="form-group">
              <label className="form-label">1. Upload Reference Headshot</label>
              
              {!headshotUrl ? (
                <div 
                  className={`file-upload-container ${isDragging ? 'dragging' : ''}`}
                  onDragOver={handleDragOver}
                  onDragLeave={handleDragLeave}
                  onDrop={handleDrop}
                  onClick={triggerFileInput}
                >
                  <input 
                    type="file" 
                    ref={fileInputRef} 
                    onChange={handleFileChange} 
                    accept="image/*" 
                    style={{ display: 'none' }} 
                  />
                  
                  {uploading ? (
                    <>
                      <div className="btn-spinner upload-icon" style={{ borderColor: 'rgba(139, 92, 246, 0.2)', borderTopColor: 'var(--primary)' }}></div>
                      <div className="upload-text">Uploading photo...</div>
                      <div className="upload-subtext">Optimizing image properties</div>
                    </>
                  ) : (
                    <>
                      <span className="upload-icon">⚡</span>
                      <div className="upload-text">Drag & drop headshot here</div>
                      <div className="upload-subtext">or click to browse from system (PNG, JPG)</div>
                    </>
                  )}
                </div>
              ) : (
                <div className="upload-preview-wrapper">
                  <img src={headshotUrl} alt="Headshot Reference" className="upload-preview" />
                  <div className="upload-overlay">
                    <button type="button" className="overlay-btn" onClick={() => setHeadshotUrl('')}>
                      Change Photo
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Step 2: Prompt Input */}
            <div className="form-group">
              <label className="form-label">2. Prompt Description</label>
              <textarea 
                className="prompt-textarea" 
                placeholder="Describe the mood, outfit, or theme. E.g. Standing proudly in front of a modern neon workspace..."
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                disabled={generating}
              />
              
              <div className="prompt-suggestions">
                {SUGGESTIONS.map((s, idx) => (
                  <button 
                    key={idx}
                    type="button" 
                    className="suggestion-pill"
                    onClick={() => setPrompt(s)}
                    disabled={generating}
                  >
                    + {s}
                  </button>
                ))}
              </div>
            </div>

            {/* Step 3: Number of Thumbnails */}
            <div className="form-group">
              <label className="form-label">3. Variations count</label>
              <div className="number-selector">
                {[1, 2, 3, 4, 5].map(num => (
                  <button
                    key={num}
                    type="button"
                    className={`number-btn ${numThumbnails === num ? 'active' : ''}`}
                    onClick={() => setNumThumbnails(num)}
                    disabled={generating}
                  >
                    {num}
                  </button>
                ))}
              </div>
              
              {/* Selected Styles Preview */}
              <div className="style-indicators">
                {Object.keys(STYLES_INFO).map((styleKey, idx) => {
                  const isActive = idx < numThumbnails;
                  return (
                    <div key={styleKey} className={`style-indicator-item ${isActive ? 'active' : ''}`}>
                      <span className="style-dot"></span>
                      <span>{STYLES_INFO[styleKey].label}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Error Message Box */}
            {error && (
              <div style={{ background: 'rgba(239, 68, 68, 0.1)', border: '1px solid var(--error)', padding: '0.75rem 1rem', borderRadius: '0.75rem', color: '#f87171', fontSize: '0.85rem', marginBottom: '1.5rem', lineHeight: '1.4' }}>
                <strong>Error:</strong> {error}
              </div>
            )}

            {/* Action CTA Button */}
            <button 
              type="submit" 
              className="cta-button"
              disabled={generating || uploading || !headshotUrl}
            >
              {generating ? (
                <>
                  <div className="btn-spinner"></div>
                  <span>Generating variations...</span>
                </>
              ) : (
                <>
                  <span>Create Thumbnail Studio</span>
                </>
              )}
            </button>
          </form>
        </section>

        {/* Right Side: Active Job & Real-time results viewer */}
        <section className="glass-card results-panel">
          <h2 className="section-title">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="2" ry="2"/>
              <circle cx="8.5" cy="8.5" r="1.5"/>
              <polyline points="21 15 16 10 5 21"/>
            </svg>
            Studio Viewport
          </h2>

          {!activeJob ? (
            <div className="empty-state">
              <span className="empty-state-icon">🎨</span>
              <div className="empty-state-text">No active studio job</div>
              <div className="empty-state-subtext">
                Upload a headshot photo and specify your theme to generate custom styled packages in real time.
              </div>
            </div>
          ) : (
            <>
              {/* Job Header */}
              <div className="job-info-header">
                <div className="job-info-details">
                  <span className="job-prompt-label">Prompt Theme</span>
                  <div className="job-prompt-text" title={activeJob.prompt}>{activeJob.prompt}</div>
                </div>
                <div className={`job-status-badge ${generating ? 'processing' : activeJob.status}`}>
                  {generating ? 'generating' : activeJob.status}
                </div>
              </div>

              {/* Thumbnail variations grid */}
              <div className="thumbnails-grid">
                {thumbnails.map((thumb) => {
                  const styleMeta = STYLES_INFO[thumb.style_name] || { label: thumb.style_name, desc: "" };
                  const isProcessing = thumb.status === "pending" || thumb.status === "generating";
                  const isUploaded = thumb.status === "uploaded";
                  const isFailed = thumb.status === "failed";

                  return (
                    <div 
                      key={thumb.id} 
                      className="thumbnail-card"
                      onClick={() => openLightbox(thumb)}
                    >
                      <div className="card-image-wrapper">
                        {isUploaded && thumb.imagekit_url ? (
                          <img 
                            src={thumb.imagekit_url} 
                            alt={styleMeta.label} 
                            className="card-image" 
                          />
                        ) : isFailed ? (
                          <div style={{ height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', background: 'rgba(239, 68, 68, 0.05)', color: '#f87171', padding: '1rem', textAlign: 'center' }}>
                            <span style={{ fontSize: '1.5rem', marginBottom: '0.25rem' }}>⚠️</span>
                            <span style={{ fontSize: '0.75rem', fontWeight: 'bold' }}>FAILED</span>
                          </div>
                        ) : (
                          <div className="card-skeleton">
                            <div className="skeleton-spinner"></div>
                            <span className="skeleton-text">{thumb.status}...</span>
                          </div>
                        )}
                        
                        {isUploaded && (
                          <div className="card-hover-overlay">
                            <button className="card-hover-btn">Open Variants</button>
                          </div>
                        )}
                      </div>
                      
                      <div className="card-details">
                        <div className="style-name">{styleMeta.label}</div>
                        <div className="card-status-info">
                          <span className="card-status-text" style={{ fontSize: '0.7rem' }}>
                            {isFailed ? 'Error' : isUploaded ? 'Ready' : 'Generating'}
                          </span>
                          <span className={`card-status-badge ${thumb.status}`}></span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>
      </main>

      {/* History Log Section */}
      {history.length > 0 && (
        <section className="glass-card history-section">
          <h2 className="section-title">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10"/>
              <polyline points="12 6 12 12 16 14"/>
            </svg>
            Recent Generation History
          </h2>
          
          <div className="history-grid">
            {history.map((job) => (
              <div 
                key={job.id} 
                className="history-item-card"
                onClick={() => handleSelectHistoryJob(job)}
              >
                <img 
                  src={job.headshot_url} 
                  alt="Reference Headshot" 
                  className="history-avatar" 
                />
                
                <div className="history-info">
                  <div className="history-prompt" title={job.prompt}>{job.prompt}</div>
                  <div className="history-meta">
                    <span className="history-count">{job.num_thumbnails} styles</span>
                    <span className={`job-status-badge ${job.status}`} style={{ fontSize: '0.65rem', padding: '0.1rem 0.5rem' }}>
                      {job.status}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Lightbox Variant Detail Modal Overlay */}
      {activeLightbox && (
        <div className="modal-overlay" onClick={closeLightbox}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <button className="modal-close-btn" onClick={closeLightbox}>✕</button>
            
            {/* Image Preview Panel */}
            <div className="modal-preview-side">
              <img 
                src={getActiveImageUrl()} 
                alt={activeLightbox.style_name} 
                className="modal-preview-image" 
              />
            </div>
            
            {/* Details and Variant Picker Panel */}
            <div className="modal-details-side">
              <div className="modal-header-info">
                <span className="modal-style-tag">
                  {STYLES_INFO[activeLightbox.style_name]?.label || activeLightbox.style_name}
                </span>
                <h3 className="modal-title">Select Style Format</h3>
                <p className="modal-description">
                  {STYLES_INFO[activeLightbox.style_name]?.desc || "Custom style generated variation."}
                </p>
              </div>
              
              {/* Variant Pills Section */}
              <div className="variant-picker-section">
                <span className="picker-label">Aspect ratio crop (ImageKit)</span>
                
                <div className="variant-pills">
                  {/* Large Square */}
                  <div 
                    className={`variant-pill ${selectedSize === 'large' ? 'active' : ''}`}
                    onClick={() => setSelectedSize('large')}
                  >
                    <div className="variant-meta">
                      <span className="variant-name">Large Square (1:1)</span>
                      <span className="variant-dims">1080 x 1080px • Instagram Post / Avatar</span>
                    </div>
                    <div className="variant-check"></div>
                  </div>

                  {/* Medium Portrait */}
                  <div 
                    className={`variant-pill ${selectedSize === 'medium' ? 'active' : ''}`}
                    onClick={() => setSelectedSize('medium')}
                  >
                    <div className="variant-meta">
                      <span className="variant-name">Vertical Shorts (9:16)</span>
                      <span className="variant-dims">1080 x 1920px • YouTube Shorts / TikTok</span>
                    </div>
                    <div className="variant-check"></div>
                  </div>

                  {/* Small Landscape */}
                  <div 
                    className={`variant-pill ${selectedSize === 'small' ? 'active' : ''}`}
                    onClick={() => setSelectedSize('small')}
                  >
                    <div className="variant-meta">
                      <span className="variant-name">Landscape Video (16:9)</span>
                      <span className="variant-dims">1280 x 720px • Standard Video Thumbnail</span>
                    </div>
                    <div className="variant-check"></div>
                  </div>
                </div>
              </div>
              
              {/* Download CTA */}
              <a 
                href={getActiveImageUrl()} 
                download={`${activeLightbox.style_name}_${selectedSize}.png`}
                target="_blank"
                rel="noreferrer"
                className="download-btn"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>
                </svg>
                Download format
              </a>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export default App;
