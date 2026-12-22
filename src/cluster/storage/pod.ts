import { V1Binding, V1Pod } from "../../client/index.js";
import { Invalid, NotFound } from "../../client/errors.js";
import type * as context from "../../go/context.js";
import { ErrorList } from "../../apimachinery/pkg/util/validation/field/errors.js";
import { newPath } from "../../apimachinery/pkg/util/validation/field/path.js";
import {
	validateContainerResourceRequirements,
	validateInitContainers,
} from "../../apis/core/validation/validation.js";
import { setDefaultsPodResources } from "../apis/core/v1/defaults.js";
import { Etcd } from "../etcd.js";
import { Store } from "./store.js";

export class PodStore extends Store<V1Pod> {
	constructor(ctx: context.Context, etcd: Etcd) {
		super(ctx, etcd, {
			apiVersion: "v1",
			defaultQualifiedResource: "pods",
			kind: "Pod",
			singularQualifiedResource: "pod",
			namespaced: true,
		});
	}

	protected override async prepareCreate(pod: V1Pod): Promise<void> {
		setDefaultsPodResources(pod);
	}

	protected override async prepareUpdate(pod: V1Pod): Promise<void> {
		setDefaultsPodResources(pod);
	}

	protected async validateCreate(pod: V1Pod): Promise<void> {
		if (!pod.metadata?.name) {
			throw new Error("Pod name is required");
		}

		if (!pod.spec) {
			throw new Error("Pod spec is required");
		}
		// https://github.com/kubernetes/kubernetes/issues/121787
		pod.spec.enableServiceLinks ??= true;
		for (const container of pod.spec.containers ?? []) {
			for (const envVar of container.env ?? []) {
				if (envVar.valueFrom?.fieldRef && !envVar.valueFrom.fieldRef.apiVersion) {
					envVar.valueFrom.fieldRef.apiVersion = "v1";
				}
			}
		}
		for (const vol of pod.spec.volumes ?? []) {
			for (const item of vol.downwardAPI?.items ?? []) {
				if (item.fieldRef && !item.fieldRef.apiVersion) {
					item.fieldRef.apiVersion = "v1";
				}
			}
			for (const src of vol.projected?.sources ?? []) {
				for (const item of src.downwardAPI?.items ?? []) {
					if (item.fieldRef && !item.fieldRef.apiVersion) {
						item.fieldRef.apiVersion = "v1";
					}
				}
			}
		}
		if (!pod.spec.containers || pod.spec.containers.length === 0) {
			throw new Invalid(`Pod "${pod.metadata.name}" is invalid: spec.containers: Required value`);
		}
		if (pod.spec.dnsPolicy === "None" && !pod.spec.dnsConfig) {
			throw new Invalid(
				`Pod "${pod.metadata.name}" is invalid: spec.dnsConfig: Required value: must provide \`dnsConfig\` when \`dnsPolicy\` is None`,
			);
		}
		if (
			pod.spec.dnsPolicy === "None" &&
			pod.spec.dnsConfig &&
			(!pod.spec.dnsConfig.nameservers || pod.spec.dnsConfig.nameservers.length === 0)
		) {
			throw new Invalid(
				`Pod "${pod.metadata.name}" is invalid: spec.dnsConfig.nameservers: Required value: must provide at least one DNS nameserver when \`dnsPolicy\` is None`,
			);
		}
		const errs = new ErrorList();
		errs.push(
			...validateInitContainers(
				pod.spec.initContainers ?? [],
				pod.spec.containers,
				newPath("spec", "initContainers"),
			),
		);
		for (const [field, containers] of [
			["initContainers", pod.spec.initContainers],
			["containers", pod.spec.containers],
		] as const) {
			for (const [i, container] of (containers ?? []).entries()) {
				const path = newPath("spec", field).index(i).child("resources");
				errs.push(...validateContainerResourceRequirements(container.resources, path));
			}
		}
		const err = errs.toAggregate();
		if (err) {
			throw new Invalid(`Pod "${pod.metadata.name}" is invalid: ${err.message}`);
		}
	}

	protected async validateUpdate(pod: V1Pod, existing: V1Pod): Promise<void> {
		await this.validateCreate(pod);
		if (pod.spec && pod.spec.nodeName === undefined) {
			pod.spec.nodeName = existing.spec?.nodeName;
		}
		if (pod.spec?.nodeName !== existing.spec?.nodeName) {
			throw new Invalid(
				`Pod "${pod.metadata?.name}" is invalid: spec: Forbidden: pod updates may not change fields other than spec.containers[*].image`,
			);
		}
	}

	async bind(name: string, namespace: string, binding: V1Binding): Promise<V1Pod> {
		const pod = await this.get(name, namespace);
		if (!pod) {
			throw new NotFound(`Pod "${name}" not found`);
		}
		if (!binding.target.name) {
			throw new Invalid(`Binding "${name}" is invalid: target.name: Required value`);
		}
		if (pod.spec?.nodeName) {
			throw new Invalid(`Pod "${name}" is invalid: spec.nodeName: Invalid value: already assigned`);
		}

		pod.spec ??= { containers: [] };
		pod.spec.nodeName = binding.target.name;
		return await this.update(name, pod, { skipValidateUpdate: true });
	}
}
