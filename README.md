# Distributed File System

A scalable distributed file system with metadata management, file chunking, node replication, and fault tolerance — inspired by systems like HDFS and IPFS.

## Features

- **Metadata Management**: Efficient tracking of file metadata and chunk information
- **File Chunking**: Automatic splitting of large files into manageable chunks
- **Node Replication**: Configurable replication factor for fault tolerance
- **REST API**: Simple and intuitive API for file operations
- **Fault Tolerance**: Automatic replication and recovery mechanisms
- **Modern UI**: React-based frontend with Material UI components

## Architecture

The system consists of four main components:

1. **Frontend**

   - React-based user interface
   - Material UI components
   - Responsive design for all devices

2. **API Gateway**

   - Handles client requests
   - Coordinates between services
   - Manages file upload/download operations

3. **Metadata Service**

   - Stores file metadata
   - Manages chunk information
   - Tracks storage node locations

4. **Storage Service**
   - Handles actual file storage
   - Manages file chunks
   - Implements replication
