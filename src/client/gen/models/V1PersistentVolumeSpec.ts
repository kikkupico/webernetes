/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1AWSElasticBlockStoreVolumeSource } from "./V1AWSElasticBlockStoreVolumeSource.js";
import type { V1AzureDiskVolumeSource } from "./V1AzureDiskVolumeSource.js";
import type { V1AzureFilePersistentVolumeSource } from "./V1AzureFilePersistentVolumeSource.js";
import type { V1CSIPersistentVolumeSource } from "./V1CSIPersistentVolumeSource.js";
import type { V1CephFSPersistentVolumeSource } from "./V1CephFSPersistentVolumeSource.js";
import type { V1CinderPersistentVolumeSource } from "./V1CinderPersistentVolumeSource.js";
import type { V1FCVolumeSource } from "./V1FCVolumeSource.js";
import type { V1FlexPersistentVolumeSource } from "./V1FlexPersistentVolumeSource.js";
import type { V1FlockerVolumeSource } from "./V1FlockerVolumeSource.js";
import type { V1GCEPersistentDiskVolumeSource } from "./V1GCEPersistentDiskVolumeSource.js";
import type { V1GlusterfsPersistentVolumeSource } from "./V1GlusterfsPersistentVolumeSource.js";
import type { V1HostPathVolumeSource } from "./V1HostPathVolumeSource.js";
import type { V1ISCSIPersistentVolumeSource } from "./V1ISCSIPersistentVolumeSource.js";
import type { V1LocalVolumeSource } from "./V1LocalVolumeSource.js";
import type { V1NFSVolumeSource } from "./V1NFSVolumeSource.js";
import type { V1ObjectReference } from "./V1ObjectReference.js";
import type { V1PhotonPersistentDiskVolumeSource } from "./V1PhotonPersistentDiskVolumeSource.js";
import type { V1PortworxVolumeSource } from "./V1PortworxVolumeSource.js";
import type { V1QuobyteVolumeSource } from "./V1QuobyteVolumeSource.js";
import type { V1RBDPersistentVolumeSource } from "./V1RBDPersistentVolumeSource.js";
import type { V1ScaleIOPersistentVolumeSource } from "./V1ScaleIOPersistentVolumeSource.js";
import type { V1StorageOSPersistentVolumeSource } from "./V1StorageOSPersistentVolumeSource.js";
import type { V1VolumeNodeAffinity } from "./V1VolumeNodeAffinity.js";
import type { V1VsphereVirtualDiskVolumeSource } from "./V1VsphereVirtualDiskVolumeSource.js";

export interface V1PersistentVolumeSpec {
	accessModes?: Array<string>;
	awsElasticBlockStore?: V1AWSElasticBlockStoreVolumeSource;
	azureDisk?: V1AzureDiskVolumeSource;
	azureFile?: V1AzureFilePersistentVolumeSource;
	capacity?: {
		[key: string]: string;
	};
	cephfs?: V1CephFSPersistentVolumeSource;
	cinder?: V1CinderPersistentVolumeSource;
	claimRef?: V1ObjectReference;
	csi?: V1CSIPersistentVolumeSource;
	fc?: V1FCVolumeSource;
	flexVolume?: V1FlexPersistentVolumeSource;
	flocker?: V1FlockerVolumeSource;
	gcePersistentDisk?: V1GCEPersistentDiskVolumeSource;
	glusterfs?: V1GlusterfsPersistentVolumeSource;
	hostPath?: V1HostPathVolumeSource;
	iscsi?: V1ISCSIPersistentVolumeSource;
	local?: V1LocalVolumeSource;
	mountOptions?: Array<string>;
	nfs?: V1NFSVolumeSource;
	nodeAffinity?: V1VolumeNodeAffinity;
	persistentVolumeReclaimPolicy?: string;
	photonPersistentDisk?: V1PhotonPersistentDiskVolumeSource;
	portworxVolume?: V1PortworxVolumeSource;
	quobyte?: V1QuobyteVolumeSource;
	rbd?: V1RBDPersistentVolumeSource;
	scaleIO?: V1ScaleIOPersistentVolumeSource;
	storageClassName?: string;
	storageos?: V1StorageOSPersistentVolumeSource;
	volumeAttributesClassName?: string;
	volumeMode?: string;
	vsphereVolume?: V1VsphereVirtualDiskVolumeSource;
}
