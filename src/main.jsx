import React, {useMemo, useState, useEffect, useRef} from 'react';
import {createRoot} from 'react-dom/client';
import {
  Connection, PublicKey, SystemProgram, Transaction, Keypair,
  LAMPORTS_PER_SOL
} from '@solana/web3.js';
import {createUmi} from '@metaplex-foundation/umi-bundle-defaults';
import {walletAdapterIdentity} from '@metaplex-foundation/umi-signer-wallet-adapters';
import {publicKey, some, percentAmount} from '@metaplex-foundation/umi';
import {
  createV1, mplTokenMetadata, TokenStandard, fetchDigitalAsset
} from '@metaplex-foundation/mpl-token-metadata';
import {
  TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, MINT_SIZE,
  getMinimumBalanceForRentExemptMint, createInitializeMintInstruction,
  getAssociatedTokenAddress, createAssociatedTokenAccountInstruction,
  createMintToInstruction, createSetAuthorityInstruction, getMint,
  AuthorityType
} from '@solana/spl-token';
import {
  Wallet, Plus, Coins, ExternalLink, Copy, CheckCircle2,
  AlertTriangle, ShieldCheck, Zap, ArrowUpRight, RefreshCw
} from 'lucide-react';
import './style.css';

const NETWORKS = {
  devnet: {
    label: 'Devnet',
    endpoint: 'https://api.devnet.solana.com',
    explorer: 'devnet'
  },
'mainnet-beta': {
  label: 'Mainnet',
  endpoint: `${window.location.origin}/api/solana`,
  explorer: 'mainnet-beta'
}
};

const STORAGE_KEY = 'sollaunch-records';
const SCAN_LIMIT = 50;
const RPC_RETRY_LIMIT = 5;
const RPC_BASE_DELAY = 1500;

const shorten = s => s ? `${s.slice(0, 5)}...${s.slice(-5)}` : '';
const recordKey = r => `${r.cluster || 'devnet'}:${r.mint}`;

const explorer = (sig, cluster = 'devnet') =>
  cluster === 'mainnet-beta'
    ? `https://explorer.solana.com/tx/${sig}`
    : `https://explorer.solana.com/tx/${sig}?cluster=devnet`;

const mintExplorer = (mint, cluster = 'devnet') =>
  cluster === 'mainnet-beta'
    ? `https://explorer.solana.com/address/${mint}`
    : `https://explorer.solana.com/address/${mint}?cluster=devnet`;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function isRateLimitError(error) {
  const message = String(error?.message || error || '').toLowerCase();
  return message.includes('429') ||
    message.includes('too many requests') ||
    message.includes('rate limit') ||
    message.includes('http error 429');
}

async function rpcWithRetry(task, label = 'RPC 请求') {
  let lastError;

  for (let attempt = 0; attempt < RPC_RETRY_LIMIT; attempt++) {
    try {
      return await task();
    } catch (error) {
      lastError = error;
      if (!isRateLimitError(error) || attempt === RPC_RETRY_LIMIT - 1) {
        throw error;
      }

      const delay = Math.min(
        RPC_BASE_DELAY * Math.pow(2, attempt), 20000
      ) + Math.floor(Math.random() * 800);

      console.warn(
        `${label}触发 RPC 限流，第 ${attempt + 1} 次重试，等待 ${delay}ms`
      );
      await sleep(delay);
    }
  }

  throw lastError;
}

function formatTokenAmount(raw, decimals) {
  try {
    const value = BigInt(raw);
    const base = 10n ** BigInt(decimals);
    const whole = value / base;
    const fraction = value % base;
    const wholeText = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    if (decimals === 0 || fraction === 0n) return wholeText;
    const fractionText = fraction.toString()
      .padStart(decimals, '0')
      .replace(/0+$/, '');
    return `${wholeText}.${fractionText}`;
  } catch {
    return String(raw);
  }
}

function cleanMetadataText(value) {
  return typeof value === 'string'
    ? value.replace(/\0/g, '').trim()
    : '';
}

function readMetadataJson(json) {
  const extensions = json?.extensions &&
    typeof json.extensions === 'object' ? json.extensions : {};

  return {
    name: cleanMetadataText(json?.name),
    symbol: cleanMetadataText(json?.symbol),
    description: cleanMetadataText(json?.description),
    image: typeof json?.image === 'string' ? json.image : '',
    external_url: typeof json?.external_url === 'string'
      ? json.external_url : '',
    website: cleanMetadataText(extensions.website) ||
      cleanMetadataText(json?.external_url),
    telegram: cleanMetadataText(extensions.telegram),
    twitter: cleanMetadataText(extensions.twitter)
  };
}

function App() {
  const [network, setNetwork] = useState(() => {
    const saved = localStorage.getItem('sollaunch-network');
    return saved === 'mainnet-beta' ? 'mainnet-beta' : 'devnet';
  });

  const cluster = network;
  const endpoint = NETWORKS[cluster].endpoint;

  const connections = useMemo(() => ({
    devnet: new Connection(NETWORKS.devnet.endpoint, 'confirmed', {
      commitment: 'confirmed',
      confirmTransactionInitialTimeout: 60000
    }),
    'mainnet-beta': new Connection(NETWORKS['mainnet-beta'].endpoint, 'confirmed', {
      commitment: 'confirmed',
      confirmTransactionInitialTimeout: 60000
    })
  }), []);

  const connection = connections[cluster];

  const [wallet, setWallet] = useState(null);
  const [balance, setBalance] = useState(null);
  const [tab, setTab] = useState('create');

  const [standard, setStandard] = useState('spl');
  const [name, setName] = useState('');
  const [symbol, setSymbol] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [logoUploading, setLogoUploading] = useState(false);
  const [description, setDescription] = useState('');
  const [website, setWebsite] = useState('');
  const [telegram, setTelegram] = useState('');
  const [twitter, setTwitter] = useState('');
  const [supply, setSupply] = useState('1000000000');
  const [decimals, setDecimals] = useState('9');

  const [mintAuthority, setMintAuthority] = useState('revoke');
  const [freezeAuthority, setFreezeAuthority] = useState('revoke');

  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  const [chainDetails, setChainDetails] = useState({});
  const [checkingMint, setCheckingMint] = useState({});
  const [authorityBusy, setAuthorityBusy] = useState({});

  const [scanningHistory, setScanningHistory] = useState(false);
  const [scanProgress, setScanProgress] = useState('');
  const scanLock = useRef(false);

  const [importMint, setImportMint] = useState('');
  const [importing, setImporting] = useState(false);

  const [records, setRecords] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
      return Array.isArray(saved)
        ? saved.map(r => ({...r, cluster: r.cluster || 'devnet'}))
        : [];
    } catch {
      return [];
    }
  });

  const visibleRecords = records.filter(r =>
    (r.cluster || 'devnet') === cluster
  );

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
    } catch {
      setError('浏览器本地存储失败，请保存 Mint 地址，避免记录丢失。');
    }
  }, [records]);

  useEffect(() => {
    try {
      localStorage.setItem('sollaunch-network', cluster);
    } catch {}
    setBalance(null);
    setStatus('');
    setError('');
    setResult(null);
    setScanProgress('');
  }, [cluster]);

  function getConnection(recordCluster = cluster) {
    return connections[recordCluster] || connections.devnet;
  }

  function getEndpoint(recordCluster = cluster) {
    return NETWORKS[recordCluster]?.endpoint || NETWORKS.devnet.endpoint;
  }

  function getProvider() {
    const provider = window.solana;
    if (!provider?.isPhantom) {
      throw new Error('未检测到 Phantom。请安装并解锁 Phantom 钱包。');
    }
    return provider;
  }

  function checkWallet(provider, expectedWallet = wallet) {
    if (!provider?.publicKey) {
      throw new Error('Phantom 钱包尚未连接，请重新连接钱包。');
    }
    if (expectedWallet &&
      provider.publicKey.toBase58() !== expectedWallet.toBase58()) {
      throw new Error('Phantom 当前钱包与页面连接的钱包不一致，请重新连接。');
    }
  }

  async function getFreshBlockhash(conn = connection) {
    return rpcWithRetry(
      () => conn.getLatestBlockhashAndContext('confirmed'),
      '获取最新区块哈希'
    );
  }

  function saveRecord(record) {
    setRecords(prev => [
      record,
      ...prev.filter(item => recordKey(item) !== recordKey(record))
    ].slice(0, 500));
  }

  function mergeRecoveredRecords(foundRecords) {
    setRecords(prev => {
      const map = new Map();

      for (const item of prev) {
        if (item?.mint) map.set(recordKey(item), item);
      }

      for (const found of foundRecords) {
        if (!found?.mint) continue;
        const key = recordKey(found);
        const old = map.get(key) || {};

        map.set(key, {
          ...old,
          ...found,
          name: old.name && old.name !== found.mint.slice(0, 8)
            ? old.name : found.name,
          symbol: old.symbol && old.symbol !== 'TOKEN'
            ? old.symbol : found.symbol,
          description: old.description || found.description || '',
          website: old.website || found.website || '',
          telegram: old.telegram || found.telegram || '',
          twitter: old.twitter || found.twitter || '',
          logoUrl: old.logoUrl || found.logoUrl || '',
          metadataUri: old.metadataUri || found.metadataUri || '',
          supply: found.supply || old.supply || '',
          decimals: found.decimals ?? old.decimals ?? 9,
          signature: old.signature || found.signature || '',
          createdAt: old.createdAt || found.createdAt,
          creatorWallet: found.creatorWallet || old.creatorWallet || ''
        });
      }

      return [...map.values()].slice(0, 500);
    });
  }

  function extractMintFromInstruction(instruction, transaction, walletAddress) {
    if (!instruction) return null;

    const programId = instruction.programId?.toString?.() ||
      instruction.programId || '';

    const isSpl = programId === TOKEN_PROGRAM_ID.toBase58();
    const is2022 = programId === TOKEN_2022_PROGRAM_ID.toBase58();
    if (!isSpl && !is2022) return null;

    const parsed = instruction.parsed;
    const type = String(parsed?.type || '').toLowerCase();
    if (type !== 'initializemint' && type !== 'initializemint2') return null;

    const info = parsed?.info || {};
    let mint = info.mint;

    if (!mint && Array.isArray(instruction.accounts)) {
      mint = instruction.accounts[0]?.toString?.() || instruction.accounts[0];
    }
    if (!mint) return null;

    try {
      mint = new PublicKey(mint).toBase58();
    } catch {
      return null;
    }

    const blockTime = transaction.blockTime
      ? new Date(transaction.blockTime * 1000).toISOString()
      : new Date().toISOString();

    return {
      name: mint.slice(0, 8),
      symbol: 'TOKEN',
      description: '',
      website: '',
      telegram: '',
      twitter: '',
      logoUrl: '',
      metadataUri: '',
      supply: '',
      decimals: Number.isInteger(info.decimals) ? info.decimals : 9,
      standard: is2022 ? '2022' : 'spl',
      mint,
      signature: transaction.__signature || '',
      cluster,
      mintConfirmed: true,
      metadataCreated: false,
      authoritiesHandled: false,
      creationIncomplete: false,
      createdAt: blockTime,
      creatorWallet: walletAddress
    };
  }

  async function scanWalletTokens(targetWallet = wallet) {
    if (!targetWallet) {
      setError('请先连接 Phantom 钱包。');
      return;
    }
    if (scanLock.current) return;

    scanLock.current = true;
    setScanningHistory(true);
    setScanProgress(`正在扫描 ${NETWORKS[cluster].label} 最近 50 笔钱包历史...`);
    setError('');
    setStatus('');

    try {
      const walletAddress = targetWallet.toBase58();

      const signatures = await rpcWithRetry(
        () => connection.getSignaturesForAddress(
          targetWallet, {limit: SCAN_LIMIT}, 'confirmed'
        ),
        '获取钱包历史'
      );

      if (!signatures.length) {
        setScanProgress('没有查询到该钱包的历史交易。');
        return;
      }

      const recovered = new Map();
      let completed = 0;

      for (const item of signatures) {
        try {
          const transaction = await rpcWithRetry(
            () => connection.getParsedTransaction(item.signature, {
              commitment: 'confirmed',
              maxSupportedTransactionVersion: 0
            }),
            '查询历史交易'
          );

          if (transaction) {
            const txWithSignature = {
              ...transaction,
              __signature: item.signature
            };

            const instructions = [
              ...(transaction.transaction?.message?.instructions || [])
            ];

            for (const inner of transaction.meta?.innerInstructions || []) {
              instructions.push(...(inner.instructions || []));
            }

            for (const instruction of instructions) {
              const found = extractMintFromInstruction(
                instruction, txWithSignature, walletAddress
              );
              if (found) recovered.set(found.mint, found);
            }
          }
        } catch (transactionError) {
          console.warn('跳过无法读取的历史交易：', item.signature, transactionError);
        }

        completed++;
        setScanProgress(`正在扫描历史交易：${completed} / ${signatures.length}`);
        await sleep(500);
      }

      const foundRecords = [...recovered.values()];

      if (foundRecords.length) {
        mergeRecoveredRecords(foundRecords);
        setScanProgress(
          `扫描完成：找到 ${foundRecords.length} 个 Mint，已合并到当前网络的 My Tokens。`
        );
        setStatus(`链上恢复完成，找到 ${foundRecords.length} 个代币。`);
      } else {
        setScanProgress(
          `扫描完成：检查了 ${signatures.length} 笔近期交易，没有识别到 Mint 初始化记录。可以使用手动导入。`
        );
      }
    } catch (e) {
      setError(
        '链上历史扫描失败：' + (e.message || String(e)) +
        '。请稍后重试，也可以直接手动导入 Mint 地址。'
      );
      setScanProgress('扫描未完成。');
    } finally {
      setScanningHistory(false);
      scanLock.current = false;
    }
  }

  useEffect(() => {
    let active = true;

    async function restoreWallet() {
      try {
        const provider = window.solana;
        if (!provider?.isPhantom) return;

        const response = await provider.connect({onlyIfTrusted: true});
        if (!active || !response?.publicKey) return;

        setWallet(response.publicKey);

        const lamports = await rpcWithRetry(
          () => connection.getBalance(response.publicKey, 'confirmed'),
          '查询钱包余额'
        );
        if (active) setBalance(lamports / LAMPORTS_PER_SOL);
      } catch {
        // 用户未授权自动连接时不提示错误
      }
    }

    restoreWallet();
    return () => { active = false; };
  }, [connection]);

  useEffect(() => {
    let active = true;

    async function updateBalance() {
      if (!wallet) {
        setBalance(null);
        return;
      }
      try {
        const lamports = await rpcWithRetry(
          () => connection.getBalance(wallet, 'confirmed'),
          '查询钱包余额'
        );
        if (active) setBalance(lamports / LAMPORTS_PER_SOL);
      } catch (e) {
        if (active) console.warn('余额查询失败：', e);
      }
    }

    updateBalance();
    return () => { active = false; };
  }, [wallet, connection]);

  async function uploadLogo(file) {
    if (!file) return;
    setError('');

    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Logo 仅支持 JPG、PNG 或 WEBP 格式。');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Logo 图片不能超过 5MB。');
      return;
    }

    setLogoUploading(true);

    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('upload_preset', 'sollaunch_logo');

      const response = await fetch(
        'https://api.cloudinary.com/v1_1/gfvontqh/image/upload',
        {method: 'POST', body: formData}
      );
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error?.message || '图片上传失败，请检查 Cloudinary 上传预设。');
      }
      if (!data.secure_url) throw new Error('图片上传响应中没有返回图片地址。');

      setLogoUrl(data.secure_url);
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      setLogoUploading(false);
    }
  }

  async function uploadMetadataJson() {
    const metadata = {
      name: name.trim(),
      symbol: symbol.trim(),
      description: description.trim(),
      ...(logoUrl ? {image: logoUrl} : {}),
      ...(website.trim() ? {external_url: website.trim()} : {}),
      extensions: {
        ...(website.trim() ? {website: website.trim()} : {}),
        ...(telegram.trim() ? {telegram: telegram.trim()} : {}),
        ...(twitter.trim() ? {twitter: twitter.trim()} : {})
      }
    };

    const formData = new FormData();
    const jsonBlob = new Blob(
      [JSON.stringify(metadata, null, 2)],
      {type: 'application/json'}
    );

    formData.append(
      'file', jsonBlob, `${symbol.trim().toLowerCase()}-metadata.json`
    );
    formData.append('upload_preset', 'sollaunch_metadata');

    const response = await fetch(
      'https://api.cloudinary.com/v1_1/gfvontqh/raw/upload',
      {method: 'POST', body: formData}
    );
    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error?.message || 'Metadata JSON 上传失败，请检查 sollaunch_metadata 上传预设。');
    }
    if (!data.secure_url) throw new Error('Metadata 上传响应中没有返回文件地址。');

    return data.secure_url;
  }

  async function createOnchainMetadata(
    mintAddress, uri, decimalsValue, expectedWallet, selectedProgramId
  ) {
    const provider = getProvider();
    checkWallet(provider, expectedWallet);

    if (!provider.signTransaction) {
      throw new Error('Phantom 没有提供交易签名接口。');
    }

    const walletAdapter = {
      publicKey: provider.publicKey,
      signTransaction: transaction => provider.signTransaction(transaction),
      signAllTransactions: transactions =>
        provider.signAllTransactions(transactions),
      signMessage: async message => {
        const signed = await provider.signMessage(message);
        return signed.signature;
      }
    };

    const umi = createUmi(endpoint)
      .use(mplTokenMetadata())
      .use(walletAdapterIdentity(walletAdapter));

    await createV1(umi, {
      mint: publicKey(mintAddress),
      authority: umi.identity,
      name: name.trim(),
      symbol: symbol.trim(),
      uri,
      sellerFeeBasisPoints: percentAmount(0),
      tokenStandard: TokenStandard.Fungible,
      decimals: some(decimalsValue),
      splTokenProgram: publicKey(selectedProgramId.toBase58())
    }).sendAndConfirm(umi);
  }

  async function revokeAuthorities(
    mintAddress, expectedWallet, selectedProgramId
  ) {
    const provider = getProvider();
    checkWallet(provider, expectedWallet);

    const instructions = [];

    if (mintAuthority === 'revoke') {
      instructions.push(createSetAuthorityInstruction(
        new PublicKey(mintAddress), expectedWallet,
        AuthorityType.MintTokens, null, [], selectedProgramId
      ));
    }

    if (freezeAuthority === 'revoke') {
      instructions.push(createSetAuthorityInstruction(
        new PublicKey(mintAddress), expectedWallet,
        AuthorityType.FreezeAccount, null, [], selectedProgramId
      ));
    }

    if (!instructions.length) return null;

    const tx = new Transaction().add(...instructions);
    tx.feePayer = expectedWallet;

    const latest = await getFreshBlockhash();
    tx.recentBlockhash = latest.value.blockhash;
    tx.lastValidBlockHeight = latest.value.lastValidBlockHeight;

    checkWallet(provider, expectedWallet);
    const signed = await provider.signTransaction(tx);
    checkWallet(provider, expectedWallet);

    const sig = await connection.sendRawTransaction(signed.serialize(), {
      skipPreflight: false,
      preflightCommitment: 'confirmed',
      maxRetries: 5,
      minContextSlot: latest.context.slot
    });

    const confirmation = await connection.confirmTransaction({
      signature: sig,
      blockhash: latest.value.blockhash,
      lastValidBlockHeight: latest.value.lastValidBlockHeight
    }, 'confirmed');

    if (confirmation.value.err) {
      throw new Error(
        '权限撤销交易执行失败：' +
        JSON.stringify(confirmation.value.err) +
        '。交易签名：' + sig
      );
    }

    return sig;
  }

  async function connect() {
    setError('');
    setStatus('');

    try {
      const provider = getProvider();
      const response = await provider.connect();
      setWallet(response.publicKey);

      const lamports = await rpcWithRetry(
        () => connection.getBalance(response.publicKey, 'confirmed'),
        '查询钱包余额'
      );
      setBalance(lamports / LAMPORTS_PER_SOL);
      setStatus('钱包连接成功。请确认 Phantom 网络与网站选择的网络一致。');
    } catch (e) {
      setError(e.message || String(e));
    }
  }

  async function refreshBalance() {
    if (!wallet) return;
    try {
      const lamports = await rpcWithRetry(
        () => connection.getBalance(wallet, 'confirmed'),
        '刷新钱包余额'
      );
      setBalance(lamports / LAMPORTS_PER_SOL);
    } catch (e) {
      console.warn('余额刷新失败：', e);
    }
  }

  async function disconnect() {
    try {
      await window.solana?.disconnect();
    } catch {}
    setWallet(null);
    setBalance(null);
  }

  async function inspectToken(record) {
    if (!record?.mint) return;

    const recordCluster = record.cluster || 'devnet';
    const conn = getConnection(recordCluster);
    const key = recordKey(record);

    setCheckingMint(prev => ({...prev, [key]: true}));

    try {
      const mintPubkey = new PublicKey(record.mint);

      const accountInfo = await rpcWithRetry(
        () => conn.getAccountInfo(mintPubkey, 'confirmed'),
        '识别 Token Program'
      );

      if (!accountInfo) {
        throw new Error(`${NETWORKS[recordCluster].label} 上找不到该 Mint 账户。`);
      }

      let selectedProgramId;
      let selectedStandard;

      if (accountInfo.owner.equals(TOKEN_PROGRAM_ID)) {
        selectedProgramId = TOKEN_PROGRAM_ID;
        selectedStandard = 'spl';
      } else if (accountInfo.owner.equals(TOKEN_2022_PROGRAM_ID)) {
        selectedProgramId = TOKEN_2022_PROGRAM_ID;
        selectedStandard = '2022';
      } else {
        throw new Error('该地址不是受支持的 SPL Token 或 Token-2022 Mint。');
      }

      const mintInfo = await rpcWithRetry(
        () => getMint(conn, mintPubkey, 'confirmed', selectedProgramId),
        '查询 Mint 状态'
      );

      const details = {
        mint: record.mint,
        cluster: recordCluster,
        supply: mintInfo.supply.toString(),
        decimals: mintInfo.decimals,
        mintAuthority: mintInfo.mintAuthority?.toBase58() || null,
        freezeAuthority: mintInfo.freezeAuthority?.toBase58() || null,
        checkedAt: new Date().toISOString(),
        metadata: null,
        metadataJson: null,
        metadataError: null,
        error: null
      };

      try {
        const umi = createUmi(getEndpoint(recordCluster)).use(mplTokenMetadata());

        const asset = await rpcWithRetry(
          () => fetchDigitalAsset(umi, publicKey(record.mint)),
          '查询 Metaplex Metadata'
        );

        const onchainMetadata = {
          name: cleanMetadataText(asset.metadata.name),
          symbol: cleanMetadataText(asset.metadata.symbol),
          uri: cleanMetadataText(asset.metadata.uri),
          updateAuthority: String(asset.metadata.updateAuthority || ''),
          isMutable: asset.metadata.isMutable
        };

        details.metadata = onchainMetadata;

        if (onchainMetadata.uri) {
          try {
            const response = await fetch(onchainMetadata.uri);
            if (!response.ok) {
              throw new Error(`Metadata JSON 请求失败：HTTP ${response.status}`);
            }
            details.metadataJson = readMetadataJson(await response.json());
          } catch (e) {
            details.metadataError = e.message || String(e);
          }
        }
      } catch (e) {
        details.metadataError = e.message || String(e);
      }

      setChainDetails(prev => ({...prev, [key]: details}));

      const json = details.metadataJson || {};
      const metadata = details.metadata || {};

      const updatedRecord = {
        ...record,
        name: json.name || metadata.name || record.name || record.mint.slice(0, 8),
        symbol: json.symbol || metadata.symbol || record.symbol || 'TOKEN',
        description: json.description || record.description || '',
        website: json.website || json.external_url || record.website || '',
        telegram: json.telegram || record.telegram || '',
        twitter: json.twitter || record.twitter || '',
        logoUrl: json.image || record.logoUrl || '',
        metadataUri: metadata.uri || record.metadataUri || '',
        supply: formatTokenAmount(details.supply, details.decimals),
        rawSupply: details.supply,
        decimals: details.decimals,
        standard: selectedStandard,
        cluster: recordCluster,
        mintConfirmed: true,
        metadataCreated: Boolean(details.metadata),
        lastCheckedAt: details.checkedAt
      };

      saveRecord(updatedRecord);
      return updatedRecord;
    } catch (e) {
      setChainDetails(prev => ({
        ...prev,
        [key]: {
          error: e.message || String(e),
          cluster: recordCluster,
          checkedAt: new Date().toISOString()
        }
      }));
      throw e;
    } finally {
      setCheckingMint(prev => ({...prev, [key]: false}));
    }
  }

  async function importToken() {
    if (importing) return;

    let mintAddress;
    try {
      mintAddress = new PublicKey(importMint.trim()).toBase58();
    } catch {
      setError('Mint 地址格式不正确，请检查后重新输入。');
      return;
    }

    setImporting(true);
    setError('');
    setStatus(`正在验证 ${NETWORKS[cluster].label} Mint 地址...`);

    try {
      const mintPubkey = new PublicKey(mintAddress);

      const accountInfo = await rpcWithRetry(
        () => connection.getAccountInfo(mintPubkey, 'confirmed'),
        '验证 Mint 地址'
      );

      if (!accountInfo) {
        throw new Error(`${NETWORKS[cluster].label} 上没有找到该账户，请确认网络和 Mint 地址。`);
      }

      let selectedProgramId;
      let selectedStandard;

      if (accountInfo.owner.equals(TOKEN_PROGRAM_ID)) {
        selectedProgramId = TOKEN_PROGRAM_ID;
        selectedStandard = 'spl';
      } else if (accountInfo.owner.equals(TOKEN_2022_PROGRAM_ID)) {
        selectedProgramId = TOKEN_2022_PROGRAM_ID;
        selectedStandard = '2022';
      } else {
        throw new Error('这个地址不是 SPL Token 或 Token-2022 Mint 账户。');
      }

      const mintInfo = await rpcWithRetry(
        () => getMint(connection, mintPubkey, 'confirmed', selectedProgramId),
        '读取 Mint 数据'
      );

      const existing = records.find(item =>
        item.mint === mintAddress && (item.cluster || 'devnet') === cluster
      );

      const record = {
        ...(existing || {}),
        name: existing?.name || mintAddress.slice(0, 8),
        symbol: existing?.symbol || 'TOKEN',
        description: existing?.description || '',
        website: existing?.website || '',
        telegram: existing?.telegram || '',
        twitter: existing?.twitter || '',
        logoUrl: existing?.logoUrl || '',
        metadataUri: existing?.metadataUri || '',
        supply: formatTokenAmount(mintInfo.supply.toString(), mintInfo.decimals),
        rawSupply: mintInfo.supply.toString(),
        decimals: mintInfo.decimals,
        standard: selectedStandard,
        mint: mintAddress,
        signature: existing?.signature || '',
        cluster,
        mintConfirmed: true,
        metadataCreated: existing?.metadataCreated || false,
        authoritiesHandled: false,
        creationIncomplete: false,
        createdAt: existing?.createdAt || new Date().toISOString(),
        creatorWallet: existing?.creatorWallet || '',
        importedAt: new Date().toISOString()
      };

      saveRecord(record);
      setImportMint('');
      setStatus('Mint 验证成功，正在恢复 Metadata...');

      try {
        await inspectToken(record);
        setStatus('Token 导入成功，链上信息和 Metadata 已恢复。');
      } catch (inspectError) {
        setStatus(
          'Mint 已成功导入。链上详情读取暂时失败：' +
          (inspectError.message || String(inspectError)) +
          '。可以稍后点击“检查链上状态”重试。'
        );
      }
    } catch (e) {
      setError('导入失败：' + (e.message || String(e)));
      setStatus('');
    } finally {
      setImporting(false);
    }
  }

  async function revokeExistingAuthority(record, authorityType) {
    if (!wallet) {
      setError('请先连接 Phantom 钱包。');
      return;
    }

    const key = recordKey(record);
    const details = chainDetails[key];

    if (!details || details.error) {
      setError('请先成功查询链上状态。');
      return;
    }

    const authority = authorityType === 'mint'
      ? details.mintAuthority : details.freezeAuthority;

    if (!authority) {
      setError('该权限已经撤销，无需重复操作。');
      return;
    }
    if (authority !== wallet.toBase58()) {
      setError('当前连接钱包不是该权限的持有者，无法撤销。');
      return;
    }

    const confirmed = window.confirm(
      `${record.cluster === 'mainnet-beta' ? '主网' : 'Devnet'}：确定永久撤销 ${
        authorityType === 'mint' ? 'Mint Authority' : 'Freeze Authority'
      } 吗？此操作不可恢复。`
    );
    if (!confirmed) return;

    const provider = getProvider();
    const conn = getConnection(record.cluster || 'devnet');

    setAuthorityBusy(prev => ({...prev, [key]: true}));
    setError('');
    setStatus('正在准备权限撤销交易...');

    let signature = '';

    try {
      const selectedProgramId = record.standard === '2022'
        ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;

      const tx = new Transaction().add(createSetAuthorityInstruction(
        new PublicKey(record.mint),
        wallet,
        authorityType === 'mint'
          ? AuthorityType.MintTokens : AuthorityType.FreezeAccount,
        null, [], selectedProgramId
      ));

      const latest = await getFreshBlockhash(conn);
      tx.feePayer = wallet;
      tx.recentBlockhash = latest.value.blockhash;
      tx.lastValidBlockHeight = latest.value.lastValidBlockHeight;

      checkWallet(provider, wallet);
      setStatus('请在 Phantom 中确认权限撤销交易...');

      const signed = await provider.signTransaction(tx);
      checkWallet(provider, wallet);

      signature = await conn.sendRawTransaction(signed.serialize(), {
        skipPreflight: false,
        preflightCommitment: 'confirmed',
        maxRetries: 5,
        minContextSlot: latest.context.slot
      });

      const confirmation = await conn.confirmTransaction({
        signature,
        blockhash: latest.value.blockhash,
        lastValidBlockHeight: latest.value.lastValidBlockHeight
      }, 'confirmed');

      if (confirmation.value.err) {
        throw new Error(
          '权限撤销交易失败：' +
          JSON.stringify(confirmation.value.err) +
          '。交易签名：' + signature
        );
      }

      setStatus('交易已确认，正在重新读取链上状态...');
      await inspectToken(record);
      setStatus('权限交易已确认。交易：' + signature);
    } catch (e) {
      setError(
        (e.message || String(e)) +
        (signature ? `；已提交交易，请先核实交易状态：${signature}` : '')
      );
      setStatus('');
    } finally {
      setAuthorityBusy(prev => ({...prev, [key]: false}));
    }
  }

  async function createToken(e) {
    e.preventDefault();
    if (busy) return;

    setError('');
    setStatus('');
    setResult(null);

    if (!wallet) {
      setError('请先连接 Phantom 钱包。');
      return;
    }
    if (!name.trim() || !symbol.trim()) {
      setError('请填写代币名称和简称。');
      return;
    }
    if (name.trim().length > 32 || symbol.trim().length > 10) {
      setError('代币名称最多 32 个字符，简称最多 10 个字符。');
      return;
    }

    for (const [label, value] of [
      ['Website', website], ['Telegram', telegram], ['X', twitter]
    ]) {
      if (value.trim() && !/^https?:\/\//i.test(value.trim())) {
        setError(`${label} 请填写以 http:// 或 https:// 开头的完整网址。`);
        return;
      }
    }

    if (!/^\d+$/.test(supply) || BigInt(supply) <= 0n) {
      setError('发行总量必须是正整数。');
      return;
    }

    const d = Number(decimals);
    if (!Number.isInteger(d) || d < 0 || d > 9) {
      setError('Decimals 请输入 0–9 的整数。');
      return;
    }

    if (BigInt(supply) * 10n ** BigInt(d) > 18446744073709551615n) {
      setError('最小单位总量超过 SPL Token 支持范围。');
      return;
    }
    if (logoUploading) {
      setError('Logo 仍在上传，请等待上传完成。');
      return;
    }

    if (cluster === 'mainnet-beta') {
      const confirmed = window.confirm(
        '你正在 Solana Mainnet 正式主网上创建代币！\n\n' +
        '这会消耗真实 SOL，包括账户租金和网络交易手续费。\n' +
        '交易一旦上链通常不可逆，代币创建也不能简单撤销。\n\n' +
        '请确认 Phantom 已切换到 Solana Mainnet，且当前钱包和余额正确。\n\n' +
        '确定继续创建主网代币吗？'
      );
      if (!confirmed) return;
    }

    setBusy(true);

    let mintKeypair = null;
    let mintSignature = null;
    let mintConfirmed = false;
    let metadataCreated = false;
    let authoritiesHandled = false;
    let metadataUriForRecovery = '';

    const expectedWallet = wallet;
    const selectedStandard = standard;
    const selectedCluster = cluster;
    const selectedEndpoint = endpoint;
    const selectedConnection = connection;

    const selectedProgramId = selectedStandard === 'spl'
      ? TOKEN_PROGRAM_ID : TOKEN_2022_PROGRAM_ID;

    try {
      const provider = getProvider();
      checkWallet(provider, expectedWallet);

      setStatus('正在上传代币 Metadata JSON...');
      const metadataUri = await uploadMetadataJson();
      metadataUriForRecovery = metadataUri;

      setStatus('Metadata 已上传，正在准备 Mint Account...');
      checkWallet(provider, expectedWallet);

      mintKeypair = Keypair.generate();

      const rent = await rpcWithRetry(
        () => getMinimumBalanceForRentExemptMint(selectedConnection),
        '查询 Mint 账户租金'
      );

      const tx = new Transaction();
      tx.feePayer = expectedWallet;

      tx.add(
        SystemProgram.createAccount({
          fromPubkey: expectedWallet,
          newAccountPubkey: mintKeypair.publicKey,
          space: MINT_SIZE,
          lamports: rent,
          programId: selectedProgramId
        }),
        createInitializeMintInstruction(
          mintKeypair.publicKey, d, expectedWallet, expectedWallet,
          selectedProgramId
        )
      );

      const ata = await getAssociatedTokenAddress(
        mintKeypair.publicKey, expectedWallet, false, selectedProgramId
      );

      tx.add(
        createAssociatedTokenAccountInstruction(
          expectedWallet, ata, expectedWallet,
          mintKeypair.publicKey, selectedProgramId
        )
      );

      const rawSupply = BigInt(supply) * 10n ** BigInt(d);

      tx.add(createMintToInstruction(
        mintKeypair.publicKey, ata, expectedWallet,
        rawSupply, [], selectedProgramId
      ));

      const latest = await getFreshBlockhash(selectedConnection);
      tx.recentBlockhash = latest.value.blockhash;
      tx.lastValidBlockHeight = latest.value.lastValidBlockHeight;
      tx.feePayer = expectedWallet;
      tx.partialSign(mintKeypair);

      checkWallet(provider, expectedWallet);
      setStatus('请在 Phantom 中核对并签名 Mint 创建交易...');

      const signed = await provider.signTransaction(tx);
      checkWallet(provider, expectedWallet);

      setStatus(`交易已签名，正在提交到 Solana ${NETWORKS[selectedCluster].label}...`);

      const sig = await selectedConnection.sendRawTransaction(signed.serialize(), {
        skipPreflight: false,
        preflightCommitment: 'confirmed',
        maxRetries: 5,
        minContextSlot: latest.context.slot
      });

      mintSignature = sig;
      setStatus('Mint 交易已提交，正在等待链上确认...');

      const mintConfirmation = await selectedConnection.confirmTransaction({
        signature: sig,
        blockhash: latest.value.blockhash,
        lastValidBlockHeight: latest.value.lastValidBlockHeight
      }, 'confirmed');

      if (mintConfirmation.value.err) {
        throw new Error(
          'Mint 创建交易执行失败：' +
          JSON.stringify(mintConfirmation.value.err) +
          '。交易签名：' + sig
        );
      }

      mintConfirmed = true;
      setStatus('Mint 和初始代币已确认，正在写入链上 Metadata...');

      const metadataMint = mintKeypair.publicKey.toBase58();
      checkWallet(provider, expectedWallet);

      const walletAdapter = {
        publicKey: provider.publicKey,
        signTransaction: transaction => provider.signTransaction(transaction),
        signAllTransactions: transactions =>
          provider.signAllTransactions(transactions),
        signMessage: async message => {
          const signedMessage = await provider.signMessage(message);
          return signedMessage.signature;
        }
      };

      const umi = createUmi(selectedEndpoint)
        .use(mplTokenMetadata())
        .use(walletAdapterIdentity(walletAdapter));

      await createV1(umi, {
        mint: publicKey(metadataMint),
        authority: umi.identity,
        name: name.trim(),
        symbol: symbol.trim(),
        uri: metadataUri,
        sellerFeeBasisPoints: percentAmount(0),
        tokenStandard: TokenStandard.Fungible,
        decimals: some(d),
        splTokenProgram: publicKey(selectedProgramId.toBase58())
      }).sendAndConfirm(umi);

      metadataCreated = true;

      if (mintAuthority === 'revoke' || freezeAuthority === 'revoke') {
        setStatus('Metadata 已写入，正在处理 Mint / Freeze Authority...');
        await revokeAuthorities(
          metadataMint, expectedWallet, selectedProgramId
        );
      }

      authoritiesHandled = true;

      const record = {
        name: name.trim(),
        symbol: symbol.trim(),
        description,
        website,
        telegram,
        twitter,
        logoUrl,
        metadataUri,
        supply,
        decimals: d,
        standard: selectedStandard,
        mint: metadataMint,
        signature: mintSignature,
        cluster: selectedCluster,
        mintConfirmed: true,
        metadataCreated: true,
        authoritiesHandled: true,
        creationIncomplete: false,
        createdAt: new Date().toISOString(),
        creatorWallet: expectedWallet.toBase58()
      };

      saveRecord(record);
      setResult(record);
      setStatus('代币创建、初始铸造、链上 Metadata 和权限处理均已完成！');

      const lamports = await rpcWithRetry(
        () => selectedConnection.getBalance(expectedWallet, 'confirmed'),
        '刷新钱包余额'
      );
      setBalance(lamports / LAMPORTS_PER_SOL);
    } catch (e) {
      if (mintKeypair && mintSignature) {
        const partial = {
          name: name.trim(),
          symbol: symbol.trim(),
          description,
          website,
          telegram,
          twitter,
          logoUrl,
          metadataUri: metadataUriForRecovery,
          supply,
          decimals: Number(decimals),
          standard: selectedStandard,
          mint: mintKeypair.publicKey.toBase58(),
          signature: mintSignature,
          cluster: selectedCluster,
          mintConfirmed,
          metadataCreated,
          authoritiesHandled,
          creationIncomplete: true,
          createdAt: new Date().toISOString(),
          creatorWallet: expectedWallet.toBase58()
        };

        setResult(partial);
        saveRecord(partial);
      }

      setError(e.message || String(e));
      setStatus('');
    } finally {
      setBusy(false);
    }
  }

  const copy = async value => {
    try {
      await navigator.clipboard.writeText(value);
      setStatus('已复制到剪贴板。');
    } catch {
      setError('复制失败，请手动选择并复制。');
    }
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <div className="brandmark">S</div>
          <span>Sol<span className="purple">Launch</span></span>
          <span className="tag">TOKEN STUDIO</span>
        </div>

        <div className="top-actions">
          <div className="network">
            <span className={`dot ${cluster === 'devnet' ? 'green' : ''}`}></span>
            <select
              aria-label="选择 Solana 网络"
              value={cluster}
              disabled={busy}
              onChange={e => setNetwork(e.target.value)}
              style={{
                background: 'transparent',
                color: 'inherit',
                border: 'none',
                fontWeight: 700,
                cursor: 'pointer',
                outline: 'none'
              }}
            >
              <option value="devnet">Devnet</option>
              <option value="mainnet-beta">Mainnet</option>
            </select>
          </div>

          {wallet ? (
            <button className="wallet connected" onClick={disconnect} disabled={busy}>
              <span className="dot green"></span>
              {shorten(wallet.toBase58())}
            </button>
          ) : (
            <button className="wallet" onClick={connect} disabled={busy}>
              <Wallet size={16}/> Connect Wallet
            </button>
          )}
        </div>
      </header>

      <main>
        <section className="hero">
          <div className="eyebrow">
            <span className="pulse"></span> SOLANA TOKEN LAUNCHPAD
          </div>

          <h1>Create tokens.<br/><span>Make it on Solana.</span></h1>

          <p>
            在 Solana {NETWORKS[cluster].label} 上创建你的 SPL Token 或 Token-2022。
            无需编写智能合约，使用自己的钱包完成链上签名。
          </p>

          <div className="hero-stats">
            <div><b>2</b><small>Token Standards</small></div>
            <i></i>
            <div><b>{cluster === 'devnet' ? 'DEVNET' : 'MAINNET'}</b><small>Network</small></div>
            <i></i>
            <div><b>100%</b><small>Wallet Signed</small></div>
          </div>
        </section>

        {cluster === 'mainnet-beta' && (
          <div className="notice error" style={{marginBottom: 16}}>
            <AlertTriangle size={17}/>
            当前为 Solana Mainnet 正式主网。交易会消耗真实 SOL，且上链操作通常不可逆。
            请确认 Phantom 也已切换到 Solana Mainnet。
          </div>
        )}

        <div className="workspace">
          <aside className="sidebar">
            <button
              className={tab === 'create' ? 'nav active' : 'nav'}
              onClick={() => setTab('create')}
            >
              <Plus size={17}/> Create Token
            </button>

            <button
              className={tab === 'tokens' ? 'nav active' : 'nav'}
              onClick={() => setTab('tokens')}
            >
              <Coins size={17}/> My Tokens
              <span className="count">{visibleRecords.length}</span>
            </button>

            <div className="side-bottom">
              <ShieldCheck size={17}/>
              <span>
                Non-custodial
                <br/><small>Your keys stay yours</small>
              </span>
            </div>
          </aside>

          <section className="panel">
            {tab === 'create' ? (
              <>
                <div className="panel-head">
                  <div>
                    <div className="eyebrow">TOKEN DEPLOYMENT</div>
                    <h2>Create a new token</h2>
                    <p>配置代币参数并通过钱包签名创建。</p>
                  </div>
                  <div className="step">01 <span>/ 01</span></div>
                </div>

                <form onSubmit={createToken}>
                  <label>Token Standard</label>

                  <div className="standard-grid">
                    <button
                      type="button"
                      className={standard === 'spl' ? 'standard selected' : 'standard'}
                      disabled={busy}
                      onClick={() => setStandard('spl')}
                    >
                      <span className="standard-icon">◎</span>
                      <span><b>SPL Token</b><small>Classic Solana token</small></span>
                      {standard === 'spl' && <CheckCircle2 size={17}/>}
                    </button>

                    <button
                      type="button"
                      className={standard === '2022' ? 'standard selected' : 'standard'}
                      disabled={busy}
                      onClick={() => setStandard('2022')}
                    >
                      <span className="standard-icon cyan">◈</span>
                      <span><b>Token-2022</b><small>Basic Token-2022 mint</small></span>
                      {standard === '2022' && <CheckCircle2 size={17}/>}
                    </button>
                  </div>

                  <div style={{marginBottom: 20}}>
                    <label>Token Logo</label>
                    <div style={{
                      display: 'flex', alignItems: 'center', gap: 16,
                      flexWrap: 'wrap', marginTop: 8
                    }}>
                      {logoUrl ? (
                        <img src={logoUrl} alt="Token logo preview" style={{
                          width: 76, height: 76, borderRadius: 16,
                          objectFit: 'cover', border: '1px solid #51456f'
                        }}/>
                      ) : (
                        <div style={{
                          width: 76, height: 76, borderRadius: 16,
                          border: '1px dashed #65577f', display: 'grid',
                          placeItems: 'center', color: '#aaa'
                        }}>LOGO</div>
                      )}

                      <div style={{display: 'grid', gap: 7}}>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          disabled={logoUploading || busy}
                          onChange={e => uploadLogo(e.target.files?.[0])}
                        />
                        <small className="hint">
                          支持 JPG / PNG / WEBP，最大 5MB。图片会上传到 Cloudinary。
                        </small>
                        {logoUploading && <small className="hint">正在上传图片...</small>}
                        {logoUrl && (
                          <button
                            type="button"
                            disabled={busy}
                            style={{justifySelf: 'start'}}
                            onClick={() => setLogoUrl('')}
                          >移除 Logo</button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="two">
                    <div>
                      <label>Token Name</label>
                      <input value={name} onChange={e => setName(e.target.value)}
                        placeholder="e.g. Solana Star" maxLength="32" required disabled={busy}/>
                    </div>
                    <div>
                      <label>Token Symbol</label>
                      <input value={symbol}
                        onChange={e => setSymbol(e.target.value.toUpperCase())}
                        placeholder="e.g. STAR" maxLength="10" required disabled={busy}/>
                    </div>
                  </div>

                  <div>
                    <label>Description</label>
                    <textarea value={description}
                      onChange={e => setDescription(e.target.value)}
                      placeholder="介绍一下你的代币..." maxLength="500"
                      rows="3" style={{width: '100%', resize: 'vertical'}} disabled={busy}/>
                  </div>

                  <div>
                    <label>Website</label>
                    <input value={website} onChange={e => setWebsite(e.target.value)}
                      placeholder="https://your-project.com" disabled={busy}/>
                  </div>

                  <div className="two">
                    <div>
                      <label>Telegram</label>
                      <input value={telegram} onChange={e => setTelegram(e.target.value)}
                        placeholder="https://t.me/yourgroup" disabled={busy}/>
                    </div>
                    <div>
                      <label>X (Twitter)</label>
                      <input value={twitter} onChange={e => setTwitter(e.target.value)}
                        placeholder="https://x.com/yourproject" disabled={busy}/>
                    </div>
                  </div>

                  <div className="two">
                    <div>
                      <label>Total Supply</label>
                      <input value={supply} onChange={e => setSupply(e.target.value)}
                        inputMode="numeric" placeholder="1000000000" required disabled={busy}/>
                      <small className="hint">用户收到的初始代币总量</small>
                    </div>
                    <div>
                      <label>Decimals</label>
                      <select className="field-select" value={decimals}
                        onChange={e => setDecimals(e.target.value)} disabled={busy}>
                        {[0, 2, 4, 6, 8, 9].map(n =>
                          <option key={n} value={n}>{n}</option>
                        )}
                      </select>
                      <small className="hint">常见设置为 9</small>
                    </div>
                  </div>

                  <div className="divider"></div>
                  <div className="section-title">
                    AUTHORITY SETTINGS <span>Optional security controls</span>
                  </div>

                  <div className="two">
                    <div>
                      <label>Mint Authority</label>
                      <select className="field-select" value={mintAuthority}
                        onChange={e => setMintAuthority(e.target.value)} disabled={busy}>
                        <option value="revoke">Revoke after minting</option>
                        <option value="keep">Keep authority</option>
                      </select>
                      <small className="hint">撤销后无法再增发</small>
                    </div>
                    <div>
                      <label>Freeze Authority</label>
                      <select className="field-select" value={freezeAuthority}
                        onChange={e => setFreezeAuthority(e.target.value)} disabled={busy}>
                        <option value="revoke">Revoke authority</option>
                        <option value="keep">Keep authority</option>
                      </select>
                      <small className="hint">撤销后无法冻结代币账户</small>
                    </div>
                  </div>

                  <div className="fee">
                    <span>Network</span><b>Solana {NETWORKS[cluster].label}</b>
                    <span>Platform fee</span><b>0 SOL</b>
                    {balance !== null && (
                      <>
                        <span>Wallet balance</span>
                        <b>{balance.toFixed(4)} SOL</b>
                      </>
                    )}
                  </div>

                  <button className="submit" disabled={busy || logoUploading}>
                    {busy ? (
                      <><RefreshCw className="spin" size={18}/> Processing...</>
                    ) : (
                      <><Zap size={18}/> Create Token <ArrowUpRight size={17}/></>
                    )}
                  </button>
                </form>

                {status && <div className="notice success">{status}</div>}
                {error && <div className="notice error"><AlertTriangle size={17}/>{error}</div>}

                {result && (
                  <div className="result">
                    <div className="result-title">
                      {result.metadataCreated && result.authoritiesHandled && !result.creationIncomplete
                        ? <CheckCircle2 size={20}/> : <AlertTriangle size={20}/>}
                      {result.metadataCreated && result.authoritiesHandled && !result.creationIncomplete
                        ? 'Token created successfully'
                        : result.metadataCreated
                          ? 'Metadata 已写入，但权限处理未全部完成'
                          : 'Token 创建流程尚未全部完成'}
                    </div>

                    <div className="result-row">
                      <span>Network</span>
                      <b>{NETWORKS[result.cluster]?.label || result.cluster}</b>
                    </div>

                    <div className="result-row">
                      <span>Mint Address</span>
                      <b>{shorten(result.mint)}</b>
                      <button type="button" onClick={() => copy(result.mint)}><Copy size={15}/></button>
                      <a href={mintExplorer(result.mint, result.cluster)} target="_blank" rel="noreferrer">
                        <ExternalLink size={15}/>
                      </a>
                    </div>

                    <div className="result-row">
                      <span>Transaction</span>
                      <b>{shorten(result.signature)}</b>
                      {result.signature && (
                        <a href={explorer(result.signature, result.cluster)} target="_blank" rel="noreferrer">
                          <ExternalLink size={15}/>
                        </a>
                      )}
                    </div>

                    <p className="hint">
                      {result.mintConfirmed ? 'Mint 交易已确认。' : 'Mint 交易确认状态尚未确定，请先在 Explorer 核实。'}
                      {result.metadataCreated ? ' Metadata 已写入。' : ' Metadata 尚未确认完成。'}
                      {result.authoritiesHandled ? ' 权限处理已完成。' : ' 权限处理尚未确认完成。'}
                      {result.metadataUri && (
                        <> JSON：<a href={result.metadataUri} target="_blank" rel="noreferrer">查看 Metadata JSON</a></>
                      )}
                    </p>
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="panel-head">
                  <div>
                    <div className="eyebrow">YOUR DEPLOYMENTS</div>
                    <h2>My Tokens</h2>
                    <p>导入、恢复并检查当前网络的链上 Mint、权限和 Metaplex Metadata。</p>
                  </div>
                </div>

                <div style={{
                  border: '1px solid rgba(145,120,200,0.25)',
                  borderRadius: 12, padding: 14, marginBottom: 16
                }}>
                  <b>手动导入 Token（{NETWORKS[cluster].label}）</b>
                  <p className="hint">
                    输入当前网络的 Mint 地址即可导入。导入不需要连接 Phantom 钱包，也不会发起交易。
                  </p>
                  <div style={{display: 'flex', gap: 8, flexWrap: 'wrap'}}>
                    <input
                      value={importMint}
                      onChange={e => setImportMint(e.target.value)}
                      placeholder="粘贴 Mint Address"
                      disabled={importing}
                      style={{flex: '1 1 260px'}}
                    />
                    <button
                      type="button"
                      disabled={importing || !importMint.trim()}
                      onClick={importToken}
                    >
                      {importing ? '正在导入...' : '导入 Token'}
                    </button>
                  </div>
                  <small className="hint">
                    自动识别 SPL Token / Token-2022，恢复链上供应量、精度、权限和 Metadata。
                  </small>
                </div>

                {!wallet && (
                  <div className="notice">
                    当前未连接钱包。仍然可以导入和查看 Token；如需撤销当前钱包持有的权限，请先连接 Phantom。
                  </div>
                )}

                <div style={{
                  display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16
                }}>
                  <button type="button"
                    disabled={!wallet || scanningHistory}
                    onClick={() => scanWalletTokens(wallet)}>
                    <RefreshCw size={15} className={scanningHistory ? 'spin' : ''}/>
                    {scanningHistory ? '正在恢复...' : '扫描最近 50 笔历史'}
                  </button>

                  <button type="button"
                    disabled={visibleRecords.length === 0 || importing}
                    onClick={async () => {
                      for (let i = 0; i < visibleRecords.length; i++) {
                        try {
                          await inspectToken(visibleRecords[i]);
                        } catch (e) {
                          console.warn('Token 检查失败：', visibleRecords[i].mint, e);
                        }
                        if (i < visibleRecords.length - 1) await sleep(1000);
                      }
                      setStatus('当前网络全部 Token 检查任务已结束。');
                    }}>
                    <RefreshCw size={15}/> 检查全部 Token
                  </button>
                </div>

                {importing && (
                  <div className="notice success">
                    <RefreshCw size={16} className="spin"/> 正在验证 Mint 并恢复链上信息，请稍候...
                  </div>
                )}

                {scanningHistory && (
                  <div className="notice success">
                    <RefreshCw size={16} className="spin"/> {scanProgress}
                  </div>
                )}

                {!scanningHistory && scanProgress && (
                  <div className="notice success">{scanProgress}</div>
                )}

                {visibleRecords.length === 0 ? (
                  <div className="empty">
                    <Coins size={32}/>
                    <b>No tokens on {NETWORKS[cluster].label}</b>
                    <span>可以使用上方 Mint 地址导入当前网络的代币。</span>
                  </div>
                ) : (
                  <div className="records">
                    {visibleRecords.map((r, i) => {
                      const key = recordKey(r);
                      const detail = chainDetails[key];
                      const checking = checkingMint[key];
                      const processing = authorityBusy[key];

                      const mintOwned = Boolean(
                        detail?.mintAuthority &&
                        wallet?.toBase58() === detail.mintAuthority
                      );

                      const freezeOwned = Boolean(
                        detail?.freezeAuthority &&
                        wallet?.toBase58() === detail.freezeAuthority
                      );

                      const chainName = detail?.metadata?.name || r.name;
                      const chainSymbol = detail?.metadata?.symbol || r.symbol;
                      const json = detail?.metadataJson;
                      const displayImage = json?.image || r.logoUrl;

                      return (
                        <div className="record" key={key || r.signature || i}
                          style={{alignItems: 'flex-start', flexWrap: 'wrap'}}>
                          {displayImage ? (
                            <img src={displayImage} alt="" style={{
                              width: 48, height: 48, borderRadius: 12, objectFit: 'cover'
                            }}/>
                          ) : <div className="coin">◎</div>}

                          <div className="record-main" style={{minWidth: 180}}>
                            <b>{chainName}<small>{chainSymbol}</small></b>

                            <span>
                              {r.standard === 'spl' ? 'SPL Token' : 'Token-2022'}
                              {' · '}{NETWORKS[r.cluster || 'devnet']?.label || r.cluster}{' · '}
                              {r.createdAt ? new Date(r.createdAt).toLocaleString() : '创建时间未知'}
                            </span>

                            <code>{shorten(r.mint)}</code>

                            <div style={{
                              display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8
                            }}>
                              <button type="button" onClick={() => copy(r.mint)}>
                                <Copy size={14}/> 复制 Mint
                              </button>

                              {r.signature && (
                                <a href={explorer(r.signature, r.cluster || 'devnet')}
                                  target="_blank" rel="noreferrer">
                                  查看创建交易 <ExternalLink size={14}/>
                                </a>
                              )}
                            </div>

                            {r.creationIncomplete && (
                              <small className="hint">原始创建流程未全部完成，请检查链上状态。</small>
                            )}

                            {r.creatorWallet && (
                              <small className="hint">创建钱包：{shorten(r.creatorWallet)}</small>
                            )}

                            {r.importedAt && (
                              <small className="hint">
                                导入时间：{new Date(r.importedAt).toLocaleString()}
                              </small>
                            )}

                            {detail && !detail.error && (
                              <div style={{
                                marginTop: 14, padding: 12,
                                border: '1px solid rgba(145,120,200,0.25)',
                                borderRadius: 10, display: 'grid', gap: 9
                              }}>
                                <b>链上真实状态</b>
                                <span>
                                  总供应量：
                                  <b>{formatTokenAmount(detail.supply, detail.decimals)}</b>
                                </span>
                                <span>Decimals：<b>{detail.decimals}</b></span>
                                <span>
                                  Mint Authority：
                                  <b>{detail.mintAuthority ? shorten(detail.mintAuthority) : '已撤销'}</b>
                                </span>
                                <span>
                                  Freeze Authority：
                                  <b>{detail.freezeAuthority ? shorten(detail.freezeAuthority) : '已撤销'}</b>
                                </span>
                                <small className="hint">
                                  查询时间：{new Date(detail.checkedAt).toLocaleString()}
                                </small>

                                {detail.mintAuthority && !mintOwned && (
                                  <small className="hint">
                                    Mint Authority 不属于当前连接钱包，无法从当前钱包撤销。
                                  </small>
                                )}

                                {detail.freezeAuthority && !freezeOwned && (
                                  <small className="hint">
                                    Freeze Authority 不属于当前连接钱包，无法从当前钱包撤销。
                                  </small>
                                )}

                                {mintOwned && (
                                  <button type="button" disabled={processing}
                                    onClick={() => revokeExistingAuthority(r, 'mint')}>
                                    撤销 Mint Authority
                                  </button>
                                )}

                                {freezeOwned && (
                                  <button type="button" disabled={processing}
                                    onClick={() => revokeExistingAuthority(r, 'freeze')}>
                                    撤销 Freeze Authority
                                  </button>
                                )}

                                {!detail.mintAuthority && !detail.freezeAuthority && (
                                  <small className="hint">两项权限均已撤销。</small>
                                )}
                              </div>
                            )}

                            {detail?.metadata && (
                              <div style={{
                                marginTop: 12, padding: 12,
                                border: '1px solid rgba(145,120,200,0.25)',
                                borderRadius: 10, display: 'grid', gap: 8
                              }}>
                                <b>链上 Metadata</b>
                                <span>名称：{detail.metadata.name || '未设置'}</span>
                                <span>Symbol：{detail.metadata.symbol || '未设置'}</span>
                                <span style={{wordBreak: 'break-all'}}>
                                  Metadata URI：{detail.metadata.uri || '未设置'}
                                </span>
                                <span>
                                  Metadata 可修改：{detail.metadata.isMutable ? '是' : '否'}
                                </span>

                                {detail.metadata.uri && (
                                  <a href={detail.metadata.uri} target="_blank" rel="noreferrer">
                                    打开 Metadata URI <ExternalLink size={14}/>
                                  </a>
                                )}

                                {json && (
                                  <>
                                    <div className="divider"></div>
                                    <b>Metadata JSON 内容</b>
                                    {json.description && (
                                      <span style={{whiteSpace: 'pre-wrap'}}>
                                        描述：{json.description}
                                      </span>
                                    )}
                                    {json.external_url && (
                                      <a href={json.external_url} target="_blank" rel="noreferrer">
                                        项目网站 <ExternalLink size={14}/>
                                      </a>
                                    )}
                                    {json.website && (
                                      <a href={json.website} target="_blank" rel="noreferrer">
                                        Website
                                      </a>
                                    )}
                                    {json.telegram && (
                                      <a href={json.telegram} target="_blank" rel="noreferrer">
                                        Telegram
                                      </a>
                                    )}
                                    {json.twitter && (
                                      <a href={json.twitter} target="_blank" rel="noreferrer">
                                        X / Twitter
                                      </a>
                                    )}
                                    {json.image && (
                                      <a href={json.image} target="_blank" rel="noreferrer">
                                        打开 Logo 图片
                                      </a>
                                    )}
                                  </>
                                )}

                                {detail.metadataError && (
                                  <small className="hint">
                                    Metadata JSON 读取提示：{detail.metadataError}
                                  </small>
                                )}
                              </div>
                            )}

                            {detail?.metadataError && !detail.metadata && (
                              <small className="hint">
                                没有读取到 Metaplex Metadata，Mint 本身仍然有效。
                                {detail.metadataError}
                              </small>
                            )}

                            {detail?.error && (
                              <div className="notice error">查询失败：{detail.error}</div>
                            )}
                          </div>

                          <div style={{
                            display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center'
                          }}>
                            <button type="button" disabled={checking || processing}
                              onClick={() => inspectToken(r)}>
                              <RefreshCw size={15} className={checking ? 'spin' : ''}/>
                              {checking ? '查询中...' : '检查链上状态'}
                            </button>

                            <a href={mintExplorer(r.mint, r.cluster || 'devnet')}
                              target="_blank" rel="noreferrer">
                              <ExternalLink size={16}/>
                            </a>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {status && <div className="notice success">{status}</div>}
                {error && <div className="notice error"><AlertTriangle size={17}/>{error}</div>}
              </>
            )}
          </section>
        </div>

        <footer>
          <span>© 2026 SolLaunch</span>
          <span>Built for Solana <b>◎</b></span>
          <span>Non-custodial · Open source starter</span>
        </footer>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App/>);
