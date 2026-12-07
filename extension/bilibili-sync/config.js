// 开发期占位：从 Synapse 下载安装包时，构建器会用实际的站点地址与 OAuth client_id 覆盖本文件。
// 直接以「加载已解压的扩展程序」方式使用时，这里为空 → popup 会提示请重新从 Synapse 下载。
globalThis.SYNAPSE_EXTENSION_CONFIG = { baseUrl: "", clientId: "" };
