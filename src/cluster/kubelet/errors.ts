/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
// Models kubernetes/pkg/kubelet/errors.go NetworkNotReadyErrorMsg.
export const networkNotReadyErrorMsg = "network is not ready";

// Models kubernetes/pkg/kubelet/errors.go ErrNetworkUnknown.
export const errNetworkUnknown = new Error("network state unknown");

// Transient volume mount/attach retry prefix for pod workers.
export const volumeNotReadyErrorMsg = "Unable to attach or mount volumes";
