# SolLaunch

**A Solana Token Launch & Management Platform**

SolLaunch 是一个基于 Solana 区块链的代币创建与管理平台，支持 SPL Token 和 Token-2022。用户可以通过 Phantom 钱包连接网站，在 Devnet 测试网络或 Mainnet 主网上创建和管理自己的代币。

🌐 **官方网站：** https://sollaunch-delta.vercel.app/

📦 **GitHub：** https://github.com/Jason-kax/sollaunch

---

## ✨ 核心功能

### 1. Token 创建
- 支持 SPL Token
- 支持 Token-2022
- 自定义代币名称（Name）
- 自定义代币符号（Symbol）
- 设置代币精度（Decimals）
- 设置初始发行数量（Supply）
- 通过 Phantom 钱包签名并提交交易

### 2. Token Metadata
- 支持上传代币 Logo
- 支持上传 Metadata JSON
- 使用 Metaplex 创建链上代币 Metadata
- 支持查看代币名称、符号和元数据

### 3. 钱包连接
- 支持 Phantom 钱包
- 显示钱包地址和 SOL 余额
- 支持连接与断开钱包
- 所有链上交易由用户自行确认和签名

### 4. Token 管理
- My Tokens 代币管理
- 手动导入已有 Mint 地址
- 扫描钱包历史交易恢复代币记录
- 查询 Mint 地址、供应量和精度
- 查询 Mint Authority 和 Freeze Authority
- 支持撤销 Mint Authority
- 支持撤销 Freeze Authority

### 5. 网络支持
- Solana Devnet 测试网络
- Solana Mainnet 正式主网
- Helius RPC 主网代理
- Solana Explorer 交易和地址查询

---

## 🚀 在线使用

访问：

https://sollaunch-delta.vercel.app/

1. 安装 Phantom 钱包。
2. 打开 SolLaunch。
3. 连接 Phantom 钱包。
4. 选择 Devnet 或 Mainnet。
5. 填写代币信息。
6. 上传 Logo 和 Metadata（如需要）。
7. 检查交易信息。
8. 在 Phantom 中确认并签名。

**建议首次使用 Devnet 测试网络。**

---

## 💻 本地开发

### 环境要求

- Node.js 20 或更新版本
- npm
- Phantom Wallet
- Git

### 安装项目

```bash
git clone https://github.com/Jason-kax/sollaunch.git
cd sollaunch
npm install
```

### 本地运行

如果需要同时测试 Vercel API 代理：

```bash
vercel.cmd dev
```

如果只需要运行 Vite 前端：

```bash
npm run dev
```

### 生产构建

```bash
npm run build
```

---

## ⚙️ 环境变量

Mainnet RPC 通过 Vercel 后端 API 代理访问。

需要在 Vercel 项目设置中配置：

```text
HELIUS_RPC_URL
```

变量值为自己的 Helius Mainnet RPC URL。

不要将 RPC API Key 或其他私密凭据写入前端源码，也不要将 `.env.local` 提交到 GitHub。

---

## 🛠️ 技术栈

- React
- Vite
- JavaScript
- Solana Web3.js
- SPL Token
- Token-2022
- Metaplex Umi
- Metaplex Token Metadata
- Phantom Wallet
- Cloudinary
- Vercel
- Helius RPC

---

## 🔐 安全说明

- SolLaunch 不会要求用户提供钱包助记词或私钥。
- 链上交易由用户通过钱包自行签名。
- 主网操作会消耗真实 SOL。
- 撤销 Mint Authority 后，不能再通过该权限增发代币。
- 撤销 Freeze Authority 后，不能再通过该权限冻结代币账户。
- 权限撤销属于不可逆操作，请谨慎确认。
- Token 创建、发行和权限管理操作可能产生链上费用。

请先在 Devnet 测试，再进行 Mainnet 操作。

---

## 📌 项目说明

SolLaunch 是一个持续开发中的 Solana Token 创建与管理项目。

项目功能、网络支持和安全机制可能随版本更新而变化。使用者应在签名前自行检查交易内容，并对自己的链上操作负责。

---

## 📄 License

License 尚未指定。使用或分发本项目代码前，请先联系项目维护者确认授权。