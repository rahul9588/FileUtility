import { api, LightningElement, track } from 'lwc';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import FORM_FACTOR from '@salesforce/client/formFactor';

export default class FileUtility extends LightningElement {
    @api disabled = false;
    @api frontCamera = false;
    @track steps = [];
    @track showCamera = false;
    @track angleDisplay = 0;

    currentStepId = null;
    cameraStream = null;
    pictureTaken = false;
    capturedBase64 = '';
    cameraTrack = null;

    // Zoom & Torch properties
    zoomSupported = false;
    minZoom = 1;
    maxZoom = 1;
    currentZoom = 1;
    zoomStep = 0.2;
    torchSupported = false;
    flashOn = false;

    @api
    set imageList(value) {
        this.steps = JSON.parse(JSON.stringify(value));
        this.steps.forEach(step => step.added = false);
    }
    get imageList() {
        return this.steps;
    }

    desktop = true;
    isIOS = false;

    connectedCallback() {
        this.desktop = FORM_FACTOR === 'Large';
        const ua = navigator.userAgent;
        this.isIOS = /iPad|iPhone|iPod/.test(ua) && !window.MSStream;

        this.handleOrientationChange = this.handleOrientationChange.bind(this);

        // Check for permission (iOS 13+ requires explicit approval)
        if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
            DeviceOrientationEvent.requestPermission()
                .then((response) => {
                    if (response === 'granted') {
                        window.addEventListener('deviceorientation', this.handleOrientationChange);
                    }
                })
                .catch((err) => {
                    console.warn('Orientation permission denied', err);
                });
        } else {
            // Android or older iOS
            window.addEventListener('deviceorientation', this.handleOrientationChange);
        }
    }

    disconnectedCallback() {
        this.stopCamera();
        window.removeEventListener('deviceorientation', this.handleOrientationChange);
    }

    // ========== CAMERA CORE ==========

    openCamera(event) {
        this.currentStepId = event.currentTarget.dataset.id;
        this.pictureTaken = false;
        this.capturedBase64 = '';
        this.showCamera = true;
        this.currentZoom = 1;
        this.showModel(this.showCamera);
        setTimeout(() => this.startCamera(), 300);
    }

    showModel(show) {
        const modelDOM = this.template.querySelector('.camera-wrapper');
        if (!modelDOM) return;

        if (show) {
            if (this.desktop) {
                modelDOM.classList.add('slds-fade-in-open');
            } else {
                modelDOM.classList.add('show-camera-page');
                modelDOM.classList.remove('hide-camera-page');
            }
        } else {
            if (this.desktop) {
                modelDOM.classList.remove('slds-fade-in-open');
            } else {
                modelDOM.classList.remove('show-camera-page');
                modelDOM.classList.add('hide-camera-page');
            }
        }
    }

    cameraErrorMessage;

    startCamera() {
        this.cameraErrorMessage = null;
        const video = this.template.querySelector('.camera-view');

        if (this.cameraStream) {
            video.srcObject = this.cameraStream;
            video.play();
            return;
        }

        const isCameraSupported = navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function';
        if (!isCameraSupported) {
            console.error('Camera not supported on this device/browser');
            return;
        }

        const constraints = {
            video: {
                facingMode: { ideal: this.frontCamera ? "user" : "environment" },
                width: { ideal: 3264 },
                height: { ideal: 2448 },
                aspectRatio: { ideal: 4 / 3 }
            },
            audio: false
        };

        navigator.mediaDevices.getUserMedia(constraints)
            .then(stream => {
                this.cameraStream = stream;
                video.srcObject = stream;
                video.play();

                const [track] = stream.getVideoTracks();
                this.cameraTrack = track;
                const capabilities = track.getCapabilities();

                if (capabilities.zoom) {
                    this.minZoom = capabilities.zoom.min;
                    this.maxZoom = capabilities.zoom.max;
                    this.currentZoom = capabilities.zoom.min;
                    this.cameraTrack.applyConstraints({
                        advanced: [{ zoom: this.currentZoom }]
                    }).catch(error => console.warn('Failed to apply initial native zoom:', error));
                } else {
                    this.minZoom = 1;
                    this.maxZoom = 3;
                    this.currentZoom = 1;
                }

                this.torchSupported = capabilities.torch || false;
                this.flashOn = false;
            })
            .catch(err => {
                console.warn('Primary camera failed, trying fallback', err);
                navigator.mediaDevices.getUserMedia({ video: true, audio: false })
                    .then(fallbackStream => {
                        this.cameraStream = fallbackStream;
                        video.srcObject = fallbackStream;
                        video.play();
                    })
                    .catch(error => {
                        console.error("Camera access failed:", error);
                        this.cameraErrorMessage = 'Camera permission denied or device unavailable.';
                        this.showToastMessage('Error', this.cameraErrorMessage, 'error');
                    });
            });
    }

    stopCamera() {
        if (this.cameraStream) {
            this.cameraStream.getTracks().forEach(track => track.stop());
            this.cameraStream = null;
        }
    }

    handleOrientationChange(event) {
        let gamma = event.gamma; // left/right tilt
        let beta = event.beta;   // forward/back tilt

        // Ignore noise if phone is tilted upward significantly
        if (Math.abs(beta) > 60) {
            return;
        }

        let angle = 0;
        if (gamma > 45) {
            angle = 90;
        } else if (gamma < -45) {
            angle = 270;
        } else {
            angle = 0;
        }
        this.angleDisplay = angle;
    }

    async takePicture() {
        const video = this.template.querySelector('.camera-view');
        const canvas = this.template.querySelector('.camera-canvas');
        const context = canvas.getContext('2d');

        if (!video || !canvas) return;

        const vw = video.videoWidth;
        const vh = video.videoHeight;
        const scale = this.currentZoom || 1;
        let angle = this.angleDisplay;

        // Set canvas dimensions based on rotation
        if (angle === 90 || angle === 270) {
            canvas.width = vh;
            canvas.height = vw;
        } else {
            canvas.width = vw;
            canvas.height = vh;
        }

        context.save();

        // Apply rotation
        switch (angle) {
            case 90:
                context.translate(canvas.width, 0);
                context.rotate((90 * Math.PI) / 180);
                break;
            case 180:
                context.translate(canvas.width, canvas.height);
                context.rotate(Math.PI);
                break;
            case 270:
                context.translate(0, canvas.height);
                context.rotate((270 * Math.PI) / 180);
                break;
            default:
                break;
        }

        // Mirror if front camera
        if (this.frontCamera) {
            context.translate(canvas.width, 0);
            context.scale(-1, 1);
        }

        // Draw image
        if (this.cameraTrack && this.cameraTrack.getCapabilities?.().zoom) {
            context.drawImage(video, 0, 0, vw, vh);
        } else {
            const scaledWidth = vw / scale;
            const scaledHeight = vh / scale;
            const dx = (vw - scaledWidth) / 2;
            const dy = (vh - scaledHeight) / 2;
            context.drawImage(video, dx, dy, scaledWidth, scaledHeight, 0, 0, vw, vh);
        }

        context.restore();
        this.capturedBase64 = canvas.toDataURL('image/jpeg', 0.9);
        this.pictureTaken = true;
    }

    // ========== ACTIONS ==========

    retakePicture() {
        this.pictureTaken = false;
        this.capturedBase64 = '';
        setTimeout(() => this.startCamera(), 300);
    }

    savePicture() {
        const fileName = 'camera-image.jpg';
        this.updateStepWithImage(this.currentStepId, this.capturedBase64, fileName);
        this.closeCamera();
    }

    closeCamera() {
        this.showCamera = false;
        this.showModel(this.showCamera);
        this.capturedBase64 = '';
        this.pictureTaken = false;
        this.currentStepId = null;
    }

    updateStepWithImage(stepId, base64, fileName = 'camera-image.jpg') {
        this.steps = this.steps.map(step => {
            if (String(step.id) === String(stepId)) {
                return {
                    ...step,
                    uploaded: true,
                    previewUrl: base64,
                    fileName: fileName,
                    base64Data: base64.split(',')[1],
                    added: true
                };
            }
            return step;
        });
        this.handleReturn();
    }

    removeImage(event) {
        const stepId = event.target.dataset.id;
        if (this.disabled) return;
        this.steps = this.steps.map(step => {
            if (String(step.id) === String(stepId)) {
                return { ...step, uploaded: false, previewUrl: '', base64Data: '' };
            }
            return step;
        });
        this.handleReturn();
    }

    handleReturn() {
        this.dispatchEvent(new CustomEvent("change", {
            detail: { steps: this.steps },
        }));
    }

    // ========== ZOOM & FLASH ==========

    zoomIn() {
        if (this.currentZoom + this.zoomStep <= this.maxZoom) {
            this.currentZoom = parseFloat((this.currentZoom + this.zoomStep).toFixed(1));
            this.applyZoom();
        }
    }

    zoomOut() {
        if (this.currentZoom - this.zoomStep >= this.minZoom) {
            this.currentZoom = parseFloat((this.currentZoom - this.zoomStep).toFixed(1));
            this.applyZoom();
        }
    }

    applyZoom() {
        if (this.cameraTrack && this.cameraTrack.getCapabilities?.().zoom) {
            this.cameraTrack.applyConstraints({
                advanced: [{ zoom: this.currentZoom }]
            }).catch(error => console.error('Native zoom failed:', error));
        } else {
            const video = this.template.querySelector('.camera-view');
            if (video) {
                video.style.transform = `scale(${this.currentZoom})`;
            }
        }
    }

    get zoomDisplay() {
        return this.currentZoom ? `${this.currentZoom.toFixed(1)}x` : '1.0x';
    }

    toggleFlash() {
        if (!this.cameraTrack || !this.torchSupported) return;
        this.flashOn = !this.flashOn;
        this.cameraTrack.applyConstraints({
            advanced: [{ torch: this.flashOn }]
        }).catch(error => {
            console.error('Torch toggle failed', error);
            this.flashOn = !this.flashOn;
        });
    }

    async toggleCamera() {
        try {
            this.stopCamera();
            this.frontCamera = !this.frontCamera;
            await this.startCamera();
        } catch (error) {
            console.error('Error toggling camera:', error);
            this.showToastMessage('Error', 'Unable to switch camera', 'error');
        }
    }

    // ========== UTILS ==========

    showToastMessage(title, message, variant, mode) {
        const evt = new ShowToastEvent({ title, message, variant, mode });
        this.dispatchEvent(evt);
    }

    get flashLabel() { return this.flashOn ? 'Flash On' : 'Flash Off'; }
    get isFlashButtonDisabled() { return !this.torchSupported; }
    get flashIconName() { return this.flashOn ? 'standard:custom_notification' : 'utility:fallback'; }
}