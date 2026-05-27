const API_BASE = "/api";

/**
 * Uploads a headshot image file to the backend
 * @param {File} file 
 * @returns {Promise<{url: string}>}
 */
export async function uploadHeadshot(file) {
    const formData = new FormData();
    formData.append("file", file);
    
    const res = await fetch(`${API_BASE}/upload-headshot`, {
        method: "POST",
        body: formData,
    });
    
    if (!res.ok) {
        const errorText = await res.text().catch(() => "");
        throw new Error(`Failed to upload headshot: ${errorText || res.statusText}`);
    }
    
    return res.json();
}

/**
 * Creates a new thumbnail generation job
 * @param {string} prompt 
 * @param {number} numThumbnails 
 * @param {string} headshotUrl 
 * @returns {Promise<{job_id: string}>}
 */
export async function createJob(prompt, numThumbnails, headshotUrl) {
    const res = await fetch(`${API_BASE}/jobs`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
        },
        body: JSON.stringify({
            prompt,
            num_thumbnails: parseInt(numThumbnails, 10),
            headshot_url: headshotUrl,
        }),
    });
    
    if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.detail || "Failed to create job");
    }
    
    return res.json();
}

/**
 * Retrieves details/status of an existing job
 * @param {string} jobId 
 * @returns {Promise<any>}
 */
export async function getJobStatus(jobId) {
    const res = await fetch(`${API_BASE}/jobs/${jobId}`);
    if (!res.ok) {
        throw new Error(`Failed to fetch job: ${res.statusText}`);
    }
    return res.json();
}

/**
 * Subscribes to real-time events for a job via Server-Sent Events (SSE)
 * @param {string} jobId 
 * @param {object} callbacks 
 * @returns {EventSource}
 */
export function subscribeToJob(jobId, {
    onThumbnailReady,
    onThumbnailFailed,
    onJobComplete,
    onError
}) {
    const eventSource = new EventSource(`${API_BASE}/jobs/${jobId}/stream`);

    eventSource.addEventListener("thumbnail_ready", (e) => {
        if (onThumbnailReady) {
            onThumbnailReady(JSON.parse(e.data));
        }
    });

    eventSource.addEventListener("thumbnail_failed", (e) => {
        if (onThumbnailFailed) {
            onThumbnailFailed(JSON.parse(e.data));
        }
    });

    eventSource.addEventListener("job_completed", (e) => {
        if (onJobComplete) {
            onJobComplete(JSON.parse(e.data));
        }
        eventSource.close();
    });

    eventSource.addEventListener("error", (e) => {
        if (onError) {
            onError(e);
        }
        eventSource.close();
    });

    return eventSource;
}
