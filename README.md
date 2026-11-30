# SolLaunch（本地 MVP）

Windows 本地运行的 Solana Token 创建工具。默认连接 **Devnet 测试网**，支持经典 SPL Token 与 Token-2022 的基础 Mint 创建、铸造、可选撤销 Mint Authority / Freeze Authority。

## 运行方式
1. 安装 Node.js LTS（建议 20 或更新）：https://nodejs.org/
2. 解压本项目。
3. 双击 `run.bat`，等待依赖安装并启动。
4. 浏览器打开 http://127.0.0.1:5173
5. 安装 Phantom 钱包并切换到 Devnet，领取测试 SOL 后连接。

## 重要说明
- 默认 Devnet。切换 Mainnet 需要在页面中选择并输入 `MAINNET` 确认。
- 所有链上交易均由浏览器钱包签名；本项目不会索取助记词或私钥。
- 钱包需要持有足够 SOL 支付网络租金与手续费。主网操作会消耗真实 SOL。
- 此版本实现基础 Token Mint 与初始供应量铸造；**尚未实现 Logo/元数据上传、IPFS Pinning、平台收费、用户账户和后台管理**。名称/符号目前仅用于本地界面记录，不会自动写入链上 Metadata。不要将其宣传为完整商业平台。
- Token-2022 当前创建基础 Mint，不包含 Transfer Fee、Transfer Hook、Metadata Pointer 等扩展。不同钱包/交易所对 Token-2022 扩展的支持不同。
- 撤销权限不可逆：撤销 Mint Authority 后不能再增发；撤销 Freeze Authority 后不能再冻结代币账户。
- 请先在 Devnet 测试。主网交易不可撤回。使用前自行审查代码；不要在不理解交易内容时签名。

## 技术
Vite + React + `@solana/web3.js` + `@solana/spl-token`。
