适用于 `work` 提交 `631d959da7d664ef411dfd76a461d92a147ae571`。小内存服务器可在项目目录运行以下命令。启动脚本会下载本页的构建包并逐文件校验，随后在端口 3000 提供页面。

```bash
git pull --ff-only origin work && ./start.command stop && ./start.command prebuilt
```

也可先下载 `dist.tar.gz`，复制到服务器的项目目录，再运行 `./start.command prebuilt ./dist.tar.gz`。首次启动需要 Node.js 24、Corepack 和项目依赖。后续重启可复用已校验的同版本页面。

`dist.tar.gz` 的 SHA-256 为 `72175c5f61e1ccdfc10e11315ca93189ca8eea56efc30fdb9b95cb9bd05654ea`。
